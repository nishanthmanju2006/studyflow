import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import {
  ALLOWED_SCOPES,
  attackProtectionMiddleware,
  createMobileApiToken,
  createRateLimiter,
  getClientIp,
  getSecuritySummary,
  listUserTokens,
  logSecurityEvent,
  mobileApiCorsMiddleware,
  parseSafeYouTubeId,
  requireFirebaseAuth,
  requireMobileApiScope,
  revokeUserToken,
  securityHeadersMiddleware,
  type ApiScope,
  type AuthedApiContext,
} from './server-security.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

// Shared Gemini client for text, structured JSON, and embeddings
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for audio transcription & TTS
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface CaptionLine {
  startSec: number;
  durSec: number;
  text: string;
}

interface TranscriptCacheEntry {
  youtubeId: string;
  title: string;
  channelTitle: string;
  durationSec: number;
  lines: CaptionLine[];
  fetchedAt: number;
}

interface SegmentEmbeddingCache {
  vectors: number[][];
  texts: string[];
  updatedAt: number;
}

// In-memory transcript, deck, & embedding caches (avoids re-processing identical videos)
const transcriptCache = new Map<string, TranscriptCacheEntry>();
const embeddingCache = new Map<string, SegmentEmbeddingCache>();
const deckCache = new Map<string, { payload: Record<string, unknown>; cachedAt: number }>();
const DECK_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const DECK_CACHE_MAX_SIZE = 200;

function getCachedDeck(key: string): Record<string, unknown> | null {
  const hit = deckCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.cachedAt > DECK_CACHE_TTL_MS) {
    deckCache.delete(key);
    return null;
  }
  return hit.payload;
}

function setCachedDeck(key: string, payload: Record<string, unknown>): void {
  if (deckCache.size >= DECK_CACHE_MAX_SIZE) {
    const oldestKey = deckCache.keys().next().value;
    if (oldestKey) deckCache.delete(oldestKey);
  }
  deckCache.set(key, { payload, cachedAt: Date.now() });
}

function safeParseJson<T>(raw: string | undefined, fallback: T): T {
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallback;
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(unfenced) as T;
  } catch {
    const firstBrace = unfenced.indexOf('{');
    const lastBrace = unfenced.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(unfenced.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

function ensureApiKey(res: express.Response): boolean {
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
    });
    return false;
  }
  return true;
}

function getLanguageName(code: string | undefined): string {
  if (code === 'ta') return 'Tamil';
  if (code === 'hi') return 'Hindi';
  return 'English';
}

function formatError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
    return {
      status: 403,
      message: 'Please check your GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      message: 'API rate limit or quota reached. Please wait a moment and try again.',
    };
  }
  return { status: 500, message: msg || 'Unexpected server error.' };
}

async function withRetry<T>(fn: () => Promise<T>, retries = 1): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : '';
      const isRetryable = msg.includes('503') || msg.includes('ECONNRESET') || msg.includes('429');
      if (!isRetryable || i === retries) throw err;
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  throw lastErr;
}

function safeYouTubeIdFromUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;

  // Support mobile share text containing a YouTube URL anywhere inside the string
  const embeddedUrlMatch = trimmed.match(
    /https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/[^\s"'<>]+/i,
  );
  const candidate = embeddedUrlMatch ? embeddedUrlMatch[0].replace(/[),.;!?]+$/, '') : trimmed;

  try {
    const normalized = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
    const u = new URL(normalized);
    const host = u.hostname.replace(/^(?:www|m)\./, '').toLowerCase();
    if (!['youtube.com', 'youtu.be', 'music.youtube.com', 'youtube-nocookie.com'].includes(host)) {
      return null;
    }
    let id: string | null = null;
    if (host === 'youtu.be') {
      id = u.pathname.replace(/^\//, '').split('/')[0];
    } else if (
      u.pathname.startsWith('/shorts/') ||
      u.pathname.startsWith('/embed/') ||
      u.pathname.startsWith('/live/') ||
      u.pathname.startsWith('/v/')
    ) {
      id = u.pathname.split('/')[2] || null;
    } else if (u.pathname === '/attribution_link' && u.searchParams.get('u')) {
      const inner = decodeURIComponent(u.searchParams.get('u') || '');
      const m = inner.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
      id = m ? m[1] : null;
    } else {
      id = u.searchParams.get('v');
    }
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    const fallbackMatch = trimmed.match(/(?:v=|youtu\.be\/|\/shorts\/|\/live\/|\/embed\/)([a-zA-Z0-9_-]{11})/);
    return fallbackMatch ? fallbackMatch[1] : null;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function sanitizeDeckOutput(
  parsed: ParsedDeckJson,
  durationCap = 86400,
): {
  segments: Array<{ index: number; title: string; summary: string; startSec: number; endSec: number; text: string }>;
  cards: Array<{
    topic: string;
    question: string;
    answer: string;
    difficulty: 'easy' | 'medium' | 'hard';
    timestampSec: number;
    misconception: string;
    distractors: string[];
  }>;
  suggestedResources: Array<{ title: string; note: string }>;
  keyTerms: string[];
} {
  const segments = (Array.isArray(parsed.segments) ? parsed.segments : [])
    .slice(0, 10)
    .map((s, idx) => {
      const start = Math.max(0, Math.min(durationCap, Math.round(Number(s?.startSec) || 0)));
      const end = Math.max(start + 15, Math.min(durationCap, Math.round(Number(s?.endSec) || start + 90)));
      const segTitle = String(s?.title || `Part ${idx + 1}`).trim().slice(0, 100) || `Part ${idx + 1}`;
      const segSummary = String(s?.summary || '').trim().slice(0, 400);
      const segText = String(s?.text || segSummary || segTitle).trim().slice(0, 2000);
      return {
        index: idx,
        title: segTitle,
        summary: segSummary,
        startSec: start,
        endSec: end,
        text: segText,
      };
    });

  const cards = (Array.isArray(parsed.cards) ? parsed.cards : [])
    .map((c) => {
      const topic = String(c?.topic || 'Core Concept').trim().slice(0, 110) || 'Core Concept';
      const question = String(c?.question || '').trim().slice(0, 560);
      const answer = String(c?.answer || '').trim().slice(0, 1300);
      const distractors = (Array.isArray(c?.distractors) ? c.distractors : [])
        .map((d) => String(d || '').trim().slice(0, 260))
        .filter(Boolean)
        .slice(0, 3);
      return {
        topic,
        question,
        answer,
        difficulty: (['easy', 'medium', 'hard'].includes(String(c?.difficulty))
          ? c.difficulty
          : 'medium') as 'easy' | 'medium' | 'hard',
        timestampSec: Math.max(0, Math.min(durationCap, Math.round(Number(c?.timestampSec) || 0))),
        misconception: String(c?.misconception || '').trim().slice(0, 420),
        distractors,
      };
    })
    .filter((c) => c.question.length > 0 && c.answer.length > 0)
    .slice(0, 14);

  const suggestedResources = (Array.isArray(parsed.suggestedResources) ? parsed.suggestedResources : [])
    .map((r) => ({
      title: String(r?.title || '').trim().slice(0, 150),
      note: String(r?.note || '').trim().slice(0, 800),
    }))
    .filter((r) => r.title.length > 0)
    .slice(0, 6);

  const keyTerms = (Array.isArray(parsed.keyTerms) ? parsed.keyTerms : [])
    .map((t) => String(t || '').trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 20);

  return { segments, cards, suggestedResources, keyTerms };
}

async function fetchYouTubeOEmbed(youtubeId: string): Promise<{ title: string; channelTitle: string; thumbnailUrl: string }> {
  const watchUrl = `https://www.youtube.com/watch?v=${youtubeId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
  let title = `YouTube Lecture (${youtubeId})`;
  let channelTitle = 'YouTube';
  let thumbnailUrl = `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`;

  try {
    const oRes = await fetch(oembedUrl, { signal: AbortSignal.timeout(3500) });
    if (oRes.ok) {
      const oData = (await oRes.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };
      if (oData.title) title = oData.title.slice(0, 180);
      if (oData.author_name) channelTitle = oData.author_name.slice(0, 120);
      if (oData.thumbnail_url && oData.thumbnail_url.startsWith('https://')) {
        thumbnailUrl = oData.thumbnail_url;
      }
    }
  } catch {
    // Fallback to default metadata
  }
  return { title, channelTitle, thumbnailUrl };
}

interface ParsedDeckJson {
  durationSec?: number;
  summary: string;
  keyTerms: string[];
  segments?: Array<{ index: number; title: string; summary: string; startSec: number; endSec: number; text: string }>;
  segmentMeta?: Array<{ index: number; title: string; summary: string }>;
  cards: Array<{
    topic: string;
    question: string;
    answer: string;
    difficulty: 'easy' | 'medium' | 'hard';
    timestampSec: number;
    misconception: string;
    distractors: string[];
  }>;
  mindMap: {
    nodes: Array<{
      id: string;
      label: string;
      topic: string;
      level: number;
      theory?: string;
      formula?: string;
      keyPoint?: string;
      timestampSec?: number;
      keyTerms?: string[];
    }>;
    edges: Array<{ from: string; to: string }>;
  };
  suggestedResources: Array<{ title: string; note: string }>;
}

const DECK_VIDEO_SCHEMA = {
  type: 'object',
  properties: {
    durationSec: { type: 'integer', description: 'Estimated total video duration in seconds.' },
    summary: { type: 'string', description: 'Crisp 3-5 sentence overview faithful to the video.' },
    keyTerms: {
      type: 'array',
      items: { type: 'string' },
      description: '8 to 12 essential terms mentioned in the video.',
    },
    segments: {
      type: 'array',
      description: '5 to 7 chronological topic chapters covering the full video.',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          title: { type: 'string' },
          summary: { type: 'string' },
          startSec: { type: 'integer' },
          endSec: { type: 'integer' },
          text: { type: 'string', description: 'Detailed original notes & verbatim key explanations from this section.' },
        },
        required: ['index', 'title', 'summary', 'startSec', 'endSec', 'text'],
      },
    },
    cards: {
      type: 'array',
      description: '8 to 10 high-yield flashcards anchored to exact moments in the video.',
      items: {
        type: 'object',
        properties: {
          topic: { type: 'string' },
          question: { type: 'string' },
          answer: { type: 'string' },
          difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
          timestampSec: { type: 'integer' },
          misconception: { type: 'string' },
          distractors: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: ['topic', 'question', 'answer', 'difficulty', 'timestampSec', 'misconception', 'distractors'],
      },
    },
    mindMap: {
      type: 'object',
      properties: {
        nodes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              label: { type: 'string' },
              topic: { type: 'string' },
              level: { type: 'integer' },
            },
            required: ['id', 'label', 'topic', 'level'],
          },
        },
        edges: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              from: { type: 'string' },
              to: { type: 'string' },
            },
            required: ['from', 'to'],
          },
        },
      },
      required: ['nodes', 'edges'],
    },
    suggestedResources: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['title', 'note'],
      },
    },
  },
  required: ['durationSec', 'summary', 'keyTerms', 'segments', 'cards', 'mindMap', 'suggestedResources'],
};

const COMPACT_JSON_TEMPLATE = `{
  "durationSec": 900,
  "summary": "3-4 sentence overview grounded in the lecture. Write any math/equations in LaTeX ($...$ inline, $$...$$ display).",
  "keyTerms": ["term1", "term2"],
  "segments": [
    { "index": 0, "title": "Chapter title", "summary": "1 sentence summary with key LaTeX formula if applicable", "startSec": 0, "endSec": 180, "text": "Concise original theory notes quoting key explanations, derivations, and LaTeX equations ($...$ or $$...$$)." }
  ],
  "cards": [
    { "topic": "Short topic", "question": "Clear recall or why/apply question (use LaTeX $...$ for math)", "answer": "Crisp accurate answer (use LaTeX $...$ or $$...$$ for formulas/steps)", "difficulty": "easy", "timestampSec": 30, "misconception": "Common mistake", "distractors": ["wrong1", "wrong2", "wrong3"] }
  ],
  "mindMap": {
    "nodes": [{ "id": "n1", "label": "Main idea", "topic": "Main idea", "level": 0, "theory": "1-2 sentence core explanation", "formula": "Optional LaTeX formula without $ signs", "keyPoint": "Important exam tip or pitfall", "timestampSec": 0, "keyTerms": ["term1", "term2"] }],
    "edges": [{ "from": "n1", "to": "n2" }]
  },
  "suggestedResources": [{ "title": "Topic to read next", "note": "Why it helps" }]
}`;

async function buildDeckDirectlyFromYouTubeVideo(
  youtubeId: string,
  titleHint: string,
  language: string,
): Promise<{
  title: string;
  channelTitle: string;
  durationSec: number;
  transcriptSource: 'web_grounded';
  parsed: ParsedDeckJson;
}> {
  const watchUrl = `https://www.youtube.com/watch?v=${youtubeId}`;
  const targetLangName = getLanguageName(language);

  const oembedPromise = fetchYouTubeOEmbed(youtubeId);

  let parsed: ParsedDeckJson | null = null;
  let oembed = { title: `YouTube Lecture (${youtubeId})`, channelTitle: 'YouTube', thumbnailUrl: '' };

  try {
    const [meta, interaction] = await Promise.all([
      oembedPromise,
      withTimeout(
        ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          system_instruction: `You are StudyFlow's ultra-fast lecture-to-flashcards engine. Watch the YouTube video directly and output ONLY valid raw JSON (no markdown fences, no commentary) matching this structure:\n${COMPACT_JSON_TEMPLATE}\n\nAll user-facing text MUST be in ${targetLangName}. Create 4 to 6 chronological segments with real startSec/endSec and rich original theory notes from what the speaker actually explains. Whenever the lecture includes mathematics, equations, derivations, algorithms, or physics laws, ALWAYS write them accurately in proper LaTeX ($...$ inline, $$...$$ display, escaping backslashes properly inside JSON strings as \\\\). Create 6 to 8 high-yield flashcards where timestampSec points to the exact second in the video, with difficulty (easy|medium|hard), 1 misconception, and 3 short distractors. Populate every mindMap node with concise theory, optional LaTeX formula (when mathematical), keyPoint exam tip, timestampSec, and 2-3 related keyTerms.`,
          input: [
            {
              type: 'video',
              uri: watchUrl,
            },
            {
              type: 'text',
              text: `Extract original study content and flashcards directly from this YouTube video.${titleHint ? ` Title hint: ${titleHint}` : ''}`,
            },
          ],
          generation_config: { thinking_level: 'minimal' },
          store: false,
        }),
        22000,
        'Direct video analysis',
      ),
    ]);
    oembed = meta;
    const candidate = safeParseJson<ParsedDeckJson | null>(interaction.output_text, null);
    if (candidate && Array.isArray(candidate.cards) && candidate.cards.length >= 2) {
      parsed = candidate;
    }
  } catch (err) {
    console.warn('Direct video URI analysis fallback triggered:', err instanceof Error ? err.message : String(err));
    oembed = await oembedPromise;
  }

  // Fast fallback (typically 5-8s) using real oEmbed title & channel for very long (2h+), private, or slow videos
  if (!parsed) {
    const resolvedTitle = titleHint || oembed.title;
    const fallbackInteraction = await withRetry(() =>
      withTimeout(
        ai.interactions.create({
          model: 'gemini-helium',
          system_instruction: `You are StudyFlow's fast lecture structuring engine. Output ONLY valid raw JSON (no markdown fences, no commentary) matching this structure:\n${COMPACT_JSON_TEMPLATE}\n\nAll user-facing text MUST be in ${targetLangName}. Create 4 to 5 accurate chronological segments covering the lecture topic arc with clear theory notes. Whenever the topic involves mathematics, formulas, equations, physics laws, or algorithms, ALWAYS write them accurately in proper LaTeX ($...$ inline, $$...$$ display, escaped as \\\\ in JSON). Create 6 to 8 high-yield flashcards (definitions, why, and apply questions) with realistic timestamps, 1 misconception, and 3 short distractors each, plus a rich mind map (each node includes theory, optional formula, keyPoint, timestampSec, and keyTerms) and 2 suggested resources.`,
          input: `Lecture Title: ${resolvedTitle}\nChannel: ${oembed.channelTitle}\nYouTube URL: ${watchUrl}`,
          generation_config: { thinking_level: 'minimal' },
          store: false,
        }),
        20000,
        'Fallback deck generation',
      ),
    );
    parsed = safeParseJson<ParsedDeckJson>(fallbackInteraction.output_text, {
      durationSec: 900,
      summary: `${resolvedTitle} by ${oembed.channelTitle}.`,
      keyTerms: [],
      segments: [],
      cards: [],
      mindMap: { nodes: [], edges: [] },
      suggestedResources: [],
    });
  }

  const finalTitle = (titleHint || oembed.title || `YouTube Lecture (${youtubeId})`).trim().slice(0, 180);
  const rawSegments = Array.isArray(parsed.segments) ? parsed.segments : [];
  const maxSegEnd = rawSegments.reduce((mx, s) => Math.max(mx, Number(s.endSec) || 0), 0);
  const maxCardTs = (parsed.cards || []).reduce((mx, c) => Math.max(mx, Number(c.timestampSec) || 0), 0);
  const durationSec = Math.max(60, Math.min(86400, Math.round(Math.max(Number(parsed.durationSec) || 0, maxSegEnd, maxCardTs + 30)) || 900));

  return {
    title: finalTitle,
    channelTitle: (oembed.channelTitle || 'YouTube').trim().slice(0, 120),
    durationSec,
    transcriptSource: 'web_grounded',
    parsed,
  };
}

function safePlaylistIdFromUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (!['youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host)) return null;
    const list = u.searchParams.get('list');
    return list && /^[a-zA-Z0-9_-]{10,64}$/.test(list) ? list : null;
  } catch {
    return null;
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/\n+/g, ' ')
    .trim();
}

function parseJsonObjectFromHtml(html: string, marker: string): Record<string, unknown> | null {
  const idx = html.indexOf(marker);
  if (idx === -1) return null;
  const start = html.indexOf('{', idx + marker.length);
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, i + 1)) as Record<string, unknown>;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

async function fetchYouTubeCaptionsAndMeta(youtubeId: string): Promise<TranscriptCacheEntry> {
  const cached = transcriptCache.get(youtubeId);
  if (cached && Date.now() - cached.fetchedAt < 6 * 60 * 60 * 1000) {
    return cached;
  }

  // Strictly construct URLs from the validated 11-char ID (prevents SSRF)
  const watchUrl = `https://www.youtube.com/watch?v=${youtubeId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;

  let title = `YouTube Lecture (${youtubeId})`;
  let channelTitle = 'YouTube';
  let durationSec = 0;
  let lines: CaptionLine[] = [];

  try {
    const oRes = await fetch(oembedUrl, { signal: AbortSignal.timeout(6000) });
    if (oRes.ok) {
      const oData = (await oRes.json()) as { title?: string; author_name?: string };
      if (oData.title) title = oData.title.slice(0, 180);
      if (oData.author_name) channelTitle = oData.author_name.slice(0, 120);
    }
  } catch {
    // Non-fatal metadata fetch
  }

  try {
    const pageRes = await fetch(watchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; StudyFlowBot/1.0)',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(9000),
    });
    if (pageRes.ok) {
      const html = await pageRes.text();
      const playerResponse = parseJsonObjectFromHtml(html, 'ytInitialPlayerResponse =');
      const videoDetails = (playerResponse?.videoDetails ?? {}) as {
        title?: string;
        author?: string;
        lengthSeconds?: string;
      };
      if (videoDetails.title) title = String(videoDetails.title).slice(0, 180);
      if (videoDetails.author) channelTitle = String(videoDetails.author).slice(0, 120);
      if (videoDetails.lengthSeconds) durationSec = Number(videoDetails.lengthSeconds) || 0;

      const captions = (playerResponse?.captions ?? {}) as {
        playerCaptionsTracklistRenderer?: {
          captionTracks?: Array<{
            baseUrl?: string;
            languageCode?: string;
            kind?: string;
          }>;
        };
      };
      const tracks = captions.playerCaptionsTracklistRenderer?.captionTracks ?? [];
      const preferred =
        tracks.find((t) => t.languageCode === 'en' && t.kind !== 'asr') ||
        tracks.find((t) => t.languageCode?.startsWith('en')) ||
        tracks[0];

      if (preferred?.baseUrl) {
        const parsedBase = new URL(preferred.baseUrl);
        if (parsedBase.protocol === 'https:' && parsedBase.hostname.endsWith('youtube.com')) {
          parsedBase.searchParams.set('fmt', 'json3');
          const capRes = await fetch(parsedBase.toString(), {
            signal: AbortSignal.timeout(9000),
          });
          if (capRes.ok) {
            const raw = await capRes.text();
            if (raw.trim().startsWith('{')) {
              const json3 = JSON.parse(raw) as {
                events?: Array<{
                  tStartMs?: number;
                  dDurationMs?: number;
                  segs?: Array<{ utf8?: string }>;
                }>;
              };
              for (const ev of json3.events ?? []) {
                const txt = (ev.segs ?? []).map((s) => s.utf8 || '').join('').replace(/\n+/g, ' ').trim();
                if (txt) {
                  lines.push({
                    startSec: Math.round((ev.tStartMs ?? 0) / 1000),
                    durSec: Math.max(1, Math.round((ev.dDurationMs ?? 3000) / 1000)),
                    text: txt,
                  });
                }
              }
            } else {
              const regex = /<text start="([\d.]+)"(?: dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g;
              let m: RegExpExecArray | null;
              while ((m = regex.exec(raw)) !== null) {
                const txt = decodeXmlEntities(m[3]);
                if (txt) {
                  lines.push({
                    startSec: Math.round(Number(m[1]) || 0),
                    durSec: Math.max(1, Math.round(Number(m[2]) || 3)),
                    text: txt,
                  });
                }
              }
            }
          }
        }
      }
    }
  } catch {
    // Watch page fetch failed — handled by caller
  }

  if (durationSec === 0 && lines.length > 0) {
    const last = lines[lines.length - 1];
    durationSec = last.startSec + last.durSec;
  }

  const entry: TranscriptCacheEntry = {
    youtubeId,
    title,
    channelTitle,
    durationSec,
    lines,
    fetchedAt: Date.now(),
  };
  if (lines.length > 0) {
    transcriptCache.set(youtubeId, entry);
  }
  return entry;
}

function chunkCaptionLines(lines: CaptionLine[], maxSegments = 10) {
  if (lines.length === 0) return [];
  const totalDur = (lines[lines.length - 1].startSec + lines[lines.length - 1].durSec) || 600;
  const targetWindow = Math.max(180, Math.min(600, Math.ceil(totalDur / maxSegments)));

  const buckets: Array<{ startSec: number; endSec: number; texts: string[] }> = [];
  for (const line of lines) {
    const current = buckets[buckets.length - 1];
    if (!current || line.startSec - current.startSec >= targetWindow) {
      buckets.push({
        startSec: line.startSec,
        endSec: line.startSec + line.durSec,
        texts: [line.text],
      });
    } else {
      current.endSec = Math.max(current.endSec, line.startSec + line.durSec);
      current.texts.push(line.text);
    }
  }

  return buckets.slice(0, maxSegments).map((b, idx) => ({
    index: idx,
    startSec: b.startSec,
    endSec: b.endSec,
    text: b.texts.join(' ').slice(0, 2800),
  }));
}

function chunkPlainTranscript(rawText: string, estimatedDurSec = 1200, maxSegments = 8) {
  const clean = rawText.replace(/\r\n/g, '\n').trim();
  // Detect inline timestamps like [02:15] or 02:15
  const tsLines = clean.split('\n').map((l) => l.trim()).filter(Boolean);
  const parsed: CaptionLine[] = [];
  const tsRegex = /^\[?(\d{1,2}):(\d{2})(?::(\d{2}))?\]?\s*(.+)$/;
  let matches = 0;
  for (const l of tsLines) {
    const m = tsRegex.exec(l);
    if (m) {
      matches++;
      const hasHours = m[3] !== undefined;
      const startSec = hasHours
        ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
        : Number(m[1]) * 60 + Number(m[2]);
      parsed.push({ startSec, durSec: 15, text: m[4].trim() });
    }
  }
  if (matches >= 3) {
    return chunkCaptionLines(parsed, maxSegments);
  }

  const words = clean.split(/\s+/);
  const segCount = Math.min(maxSegments, Math.max(2, Math.ceil(words.length / 220)));
  const perSeg = Math.ceil(words.length / segCount);
  const secPerWord = estimatedDurSec / Math.max(1, words.length);
  const out = [];
  for (let i = 0; i < segCount; i++) {
    const slice = words.slice(i * perSeg, (i + 1) * perSeg);
    if (slice.length === 0) break;
    const startSec = Math.round(i * perSeg * secPerWord);
    const endSec = Math.round(Math.min(words.length, (i + 1) * perSeg) * secPerWord);
    out.push({
      index: i,
      startSec,
      endSec: Math.max(startSec + 30, endSec),
      text: slice.join(' ').slice(0, 2800),
    });
  }
  return out;
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

function lexicalScore(query: string, text: string): number {
  const qTokens = query.toLowerCase().split(/\W+/).filter((t) => t.length > 2);
  const hay = text.toLowerCase();
  let score = 0;
  for (const t of qTokens) {
    if (hay.includes(t)) score += 1;
  }
  return score;
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Global security headers & safe CORS for Mobile API v1
app.use(securityHeadersMiddleware);
app.use('/api/v1', mobileApiCorsMiddleware);

// Tighten JSON payload cap for standard API routes (28mb allowed only for audio transcription uploads)
app.use('/api/audio/transcribe', express.json({ limit: '28mb' }));
app.use(express.json({ limit: '2mb' }));

// Clean malformed JSON handler (never leaks stack traces)
app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
    logSecurityEvent('malformed_payload', req.path, getClientIp(req), 'Rejected malformed JSON payload');
    res.status(400).json({ error: 'Invalid JSON request body.' });
    return;
  }
  if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
    logSecurityEvent('blocked_attack', req.path, getClientIp(req), 'Blocked oversized request payload');
    res.status(413).json({ error: 'Request payload is too large.' });
    return;
  }
  next(err);
});

// Recursive prototype-pollution & attack-probe protection
app.use(attackProtectionMiddleware);

// Rate limiting shields (global + stricter heavy AI buckets)
const globalApiLimiter = createRateLimiter({ name: 'global_api', windowMs: 60_000, max: 120 });
const heavyAiLimiter = createRateLimiter({ name: 'heavy_ai', windowMs: 60_000, max: 24 });
const tokenMgmtLimiter = createRateLimiter({ name: 'token_mgmt', windowMs: 10 * 60_000, max: 15 });

app.use('/api/', globalApiLimiter);
app.use(
  ['/api/lecture/ingest', '/api/podcast/generate', '/api/audio/transcribe', '/api/lecture/visual', '/api/concept/explain-visual', '/api/lecture/mindmap/enrich'],
  heavyAiLimiter,
);

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    models: {
      videoAndFast: 'gemini-3.5-flash-lite',
      reasoning: 'gemini-helium',
      embeddings: 'gemini-embedding-2',
      transcription: 'gemini-3.5-transcribe',
      ttsSingle: 'gemini-3.8-flash-lite-tts',
      ttsPodcast: 'gemini-3.8-flash-tts',
    },
  });
});

// Instant real-time YouTube video preview (oEmbed metadata + embed URL)
app.post('/api/youtube/preview', async (req, res) => {
  try {
    const rawUrl = String(req.body?.url || '').trim();
    const youtubeId = safeYouTubeIdFromUrl(rawUrl);
    if (!youtubeId) {
      res.status(400).json({ error: 'Enter a valid YouTube video URL or 11-character video ID.' });
      return;
    }
    const meta = await fetchYouTubeOEmbed(youtubeId);
    res.json({
      youtubeId,
      title: meta.title,
      channelTitle: meta.channelTitle,
      thumbnailUrl: meta.thumbnailUrl,
      watchUrl: `https://www.youtube.com/watch?v=${youtubeId}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${youtubeId}?rel=0`,
    });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// YouTube playlist extractor
app.post('/api/youtube/playlist', async (req, res) => {
  try {
    const rawUrl = String(req.body?.url || '').trim();
    const playlistId = safePlaylistIdFromUrl(rawUrl);
    if (!playlistId) {
      res.status(400).json({ error: 'Please provide a valid YouTube playlist URL.' });
      return;
    }
    const pageUrl = `https://www.youtube.com/playlist?list=${playlistId}`;
    const pageRes = await fetch(pageUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; StudyFlowBot/1.0)' },
      signal: AbortSignal.timeout(9000),
    });
    if (!pageRes.ok) {
      res.status(502).json({ error: 'Could not reach YouTube playlist.' });
      return;
    }
    const html = await pageRes.text();
    const data = parseJsonObjectFromHtml(html, 'ytInitialData =') as Record<string, unknown> | null;
    const items: Array<{ youtubeId: string; title: string; url: string }> = [];
    const seen = new Set<string>();

    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object' || items.length >= 15) return;
      if (Array.isArray(node)) {
        for (const el of node) walk(el);
        return;
      }
      const rec = node as Record<string, unknown>;
      const plRenderer = rec.playlistVideoRenderer as
        | { videoId?: string; title?: { runs?: Array<{ text?: string }> } }
        | undefined;
      if (plRenderer?.videoId && /^[a-zA-Z0-9_-]{11}$/.test(plRenderer.videoId) && !seen.has(plRenderer.videoId)) {
        seen.add(plRenderer.videoId);
        const title = plRenderer.title?.runs?.map((r) => r.text || '').join('') || `Lecture ${items.length + 1}`;
        items.push({
          youtubeId: plRenderer.videoId,
          title: title.slice(0, 140),
          url: `https://www.youtube.com/watch?v=${plRenderer.videoId}`,
        });
      }
      for (const val of Object.values(rec)) walk(val);
    };
    walk(data);

    res.json({ playlistId, videos: items });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Pretrained Audio Transcription (replaces Whisper with gemini-3.5-transcribe)
app.post('/api/audio/transcribe', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const audioBase64 = String(req.body?.audioBase64 || '');
    const mimeType = String(req.body?.mimeType || 'audio/webm');
    const allowedMime = ['audio/mp3', 'audio/mpeg', 'audio/wav', 'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/m4a', 'audio/x-m4a'];
    const safeMime = allowedMime.includes(mimeType.split(';')[0].trim().toLowerCase())
      ? mimeType.split(';')[0].trim().toLowerCase()
      : 'audio/webm';

    if (!audioBase64 || audioBase64.length < 50) {
      res.status(400).json({ error: 'Audio recording is empty or missing.' });
      return;
    }
    if (audioBase64.length > 26 * 1024 * 1024) {
      res.status(413).json({ error: 'Audio file exceeds 20 MB limit. Please upload a shorter clip.' });
      return;
    }

    const interaction = await withRetry(() =>
      audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: audioBase64,
            mime_type: safeMime,
          },
          {
            type: 'text',
            text: 'Transcribe this audio accurately with clear punctuation.',
          },
        ],
        store: false,
      }),
    );

    res.json({
      transcript: (interaction.output_text || '').trim(),
      model: 'gemini-3.5-transcribe',
    });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Core Lecture Ingestion Pipeline:
// - YouTube URL (no manual transcript): single-pass gemini-3.5-flash-lite with native video URI + in-memory cache
// - Transcript / Audio transcription: fast gemini-3.5-flash-lite JSON structuring
app.post('/api/lecture/ingest', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const rawUrl = String(req.body?.url || '').trim();
    const manualTranscript = String(req.body?.manualTranscript || '').trim();
    const titleHint = String(req.body?.titleHint || '').trim();
    const language = ['en', 'ta', 'hi'].includes(req.body?.language) ? req.body.language : 'en';
    const transcriptSourceInput = req.body?.transcriptSource === 'transcribe' ? 'transcribe' : 'manual';

    let youtubeId = '';
    let title = titleHint || 'Untitled Lecture';
    let channelTitle = 'Uploaded Lecture';
    let durationSec = 900;
    let transcriptSource: 'captions' | 'web_grounded' | 'transcribe' | 'manual' = transcriptSourceInput;
    let segments: Array<{ index: number; startSec: number; endSec: number; text: string }> = [];

    if (rawUrl) {
      const id = safeYouTubeIdFromUrl(rawUrl);
      if (!id && !manualTranscript) {
        res.status(400).json({ error: 'Please paste a valid YouTube lecture URL or upload/paste a transcript.' });
        return;
      }
      if (id) {
        youtubeId = id;
        // Fast path: direct single-pass native YouTube video analysis (skips blocked HTML scrape & google_search)
        if (!manualTranscript) {
          const cacheKey = `${id}:${language}`;
          const cached = getCachedDeck(cacheKey);
          if (cached) {
            res.json(cached);
            return;
          }

          const direct = await buildDeckDirectlyFromYouTubeVideo(id, titleHint, language);
          const p = direct.parsed;
          const clean = sanitizeDeckOutput(p, direct.durationSec || 86400);

          if (clean.cards.length === 0) {
            res.status(502).json({
              error: 'Could not generate flashcards for this video right now. Please try again or paste its transcript.',
            });
            return;
          }

          const responsePayload: Record<string, unknown> = {
            needsTranscript: false,
            lecture: {
              title: direct.title.slice(0, 180) || `YouTube Lecture (${id})`,
              sourceUrl: rawUrl.slice(0, 500),
              youtubeId: id,
              channelTitle: direct.channelTitle.slice(0, 120) || 'YouTube',
              durationSec: Math.max(0, Math.min(86400, direct.durationSec)),
              transcriptSource: direct.transcriptSource,
              language,
              summary: String(p.summary || '').trim().slice(0, 3800),
              keyTerms: clean.keyTerms,
              segments: clean.segments,
              mindMap: {
                nodes: (p.mindMap?.nodes || []).slice(0, 12),
                edges: (p.mindMap?.edges || []).slice(0, 20),
              },
            },
            cards: clean.cards,
            suggestedResources: clean.suggestedResources,
          };

          setCachedDeck(cacheKey, responsePayload);
          res.json(responsePayload);
          return;
        }

        const meta = await fetchYouTubeOEmbed(id);
        title = titleHint || meta.title;
        channelTitle = meta.channelTitle;
      }
    }

    if (manualTranscript) {
      if (manualTranscript.length < 60) {
        res.status(400).json({ error: 'Please provide at least a short paragraph of lecture transcript or notes (60+ characters).' });
        return;
      }
      segments = chunkPlainTranscript(manualTranscript, durationSec, 8);
    }

    if (segments.length === 0) {
      res.status(400).json({ error: 'No transcript segments could be extracted.' });
      return;
    }

    const formattedForPrompt = segments
      .map(
        (s) =>
          `[Segment ${s.index} | ${s.startSec}s–${s.endSec}s]\n${s.text.slice(0, 1800)}`,
      )
      .join('\n\n');

    const targetLangName = getLanguageName(language);

    const interaction = await withRetry(() =>
      withTimeout(
        ai.interactions.create({
          model: 'gemini-helium',
          system_instruction: `You are StudyFlow's fast academic lecture structuring engine. Analyze the timestamped lecture transcript and output ONLY valid raw JSON (no markdown fences, no commentary) matching this structure:\n{\n  "summary": "Crisp 3-4 sentence overview (use LaTeX $...$ for math).",\n  "keyTerms": ["term1", "term2"],\n  "segmentMeta": [{ "index": 0, "title": "Short title", "summary": "1 sentence summary with equation if any" }],\n  "cards": [{ "topic": "Short topic", "question": "Recall or why/apply question", "answer": "Accurate answer with LaTeX $...$ / $$...$$ for math", "difficulty": "easy", "timestampSec": 0, "misconception": "Common mistake", "distractors": ["wrong1", "wrong2", "wrong3"] }],\n  "mindMap": { "nodes": [{ "id": "n1", "label": "Idea", "topic": "Idea", "level": 0, "theory": "1-2 sentence core explanation", "formula": "Optional LaTeX formula", "keyPoint": "Exam tip", "timestampSec": 0, "keyTerms": ["term1"] }], "edges": [{ "from": "n1", "to": "n2" }] },\n  "suggestedResources": [{ "title": "Reading topic", "note": "Why it helps" }]\n}\n\nAll user-facing text MUST be in ${targetLangName}. Never invent facts outside the transcript. Format any math expressions, symbols, or equations cleanly in LaTeX (escaping backslashes as \\\\ in JSON). Anchor every flashcard timestampSec accurately to the segment's [startSec, endSec] range. Generate 6 to 8 high-yield flashcards with 3 short misconception distractors each.`,
          input: `Lecture Title: ${title}\n\nTimestamped Transcript Segments:\n${formattedForPrompt}`,
          generation_config: { thinking_level: 'minimal' },
          store: false,
        }),
        22000,
        'Transcript deck generation',
      ),
    );

    const parsed = safeParseJson<ParsedDeckJson>(interaction.output_text, {
      summary: '',
      keyTerms: [],
      segmentMeta: [],
      cards: [],
      mindMap: { nodes: [], edges: [] },
      suggestedResources: [],
    });

    const mergedSegments = segments.map((s) => {
      const m = parsed.segmentMeta?.find((sm) => sm.index === s.index);
      return {
        index: s.index,
        title: (m?.title || `Part ${s.index + 1}`).slice(0, 100),
        summary: (m?.summary || '').slice(0, 400),
        startSec: s.startSec,
        endSec: s.endSec,
        text: s.text.slice(0, 2000),
      };
    });

    const cleanManual = sanitizeDeckOutput(parsed, durationSec || 86400);
    if (cleanManual.cards.length === 0) {
      res.status(502).json({
        error: 'Could not generate flashcards from this transcript. Please try adding a bit more detail.',
      });
      return;
    }

    res.json({
      needsTranscript: false,
      lecture: {
        title: title.trim().slice(0, 180) || 'Untitled Lecture',
        sourceUrl: rawUrl.slice(0, 500),
        youtubeId,
        channelTitle: channelTitle.trim().slice(0, 120) || 'Uploaded Lecture',
        durationSec: Math.max(0, Math.min(86400, Math.round(durationSec || 900))),
        transcriptSource,
        language,
        summary: String(parsed.summary || '').trim().slice(0, 3800),
        keyTerms: cleanManual.keyTerms,
        segments: mergedSegments,
        mindMap: {
          nodes: (parsed.mindMap?.nodes || []).slice(0, 12),
          edges: (parsed.mindMap?.edges || []).slice(0, 20),
        },
      },
      cards: cleanManual.cards,
      suggestedResources: cleanManual.suggestedResources,
    });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// RAG Chat with the Lecture using gemini-embedding-2 + gemini-helium
app.post('/api/lecture/chat', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const lectureId = String(req.body?.lectureId || 'default');
    const question = String(req.body?.question || '').trim();
    const segments = (Array.isArray(req.body?.segments) ? req.body.segments : []) as Array<{
      index: number;
      title: string;
      startSec: number;
      endSec: number;
      text: string;
    }>;
    const history = (Array.isArray(req.body?.history) ? req.body.history : []) as Array<{
      role: string;
      content: string;
    }>;
    const language = getLanguageName(req.body?.language);

    if (!question) {
      res.status(400).json({ error: 'Please ask a question.' });
      return;
    }
    if (segments.length === 0) {
      res.status(400).json({ error: 'This lecture has no transcript segments yet.' });
      return;
    }

    // Retrieve top segments via real gemini-embedding-2 cosine similarity
    let rankedIndices: number[] = [];
    let usedEmbeddings = false;
    try {
      const texts = segments.map((s) => `${s.title}. ${s.text}`.slice(0, 1500));
      let cached = embeddingCache.get(lectureId);
      if (!cached || cached.texts.length !== texts.length || cached.texts[0] !== texts[0]) {
        const segEmb = await ai.models.embedContent({
          model: 'gemini-embedding-2',
          contents: texts,
        });
        const vectors = (segEmb.embeddings ?? []).map((e) => e.values ?? []);
        if (vectors.length === texts.length && vectors[0]?.length > 0) {
          cached = { vectors, texts, updatedAt: Date.now() };
          embeddingCache.set(lectureId, cached);
        }
      }
      if (cached && cached.vectors.length === segments.length) {
        const qEmb = await ai.models.embedContent({
          model: 'gemini-embedding-2',
          contents: [question],
        });
        const qVec = qEmb.embeddings?.[0]?.values ?? [];
        if (qVec.length > 0) {
          usedEmbeddings = true;
          rankedIndices = cached.vectors
            .map((v, idx) => ({ idx, score: cosineSimilarity(qVec, v) }))
            .sort((a, b) => b.score - a.score)
            .slice(0, 4)
            .map((x) => x.idx);
        }
      }
    } catch {
      // Fallback to lexical overlap if embedding endpoint is unavailable
    }

    if (rankedIndices.length === 0) {
      rankedIndices = segments
        .map((s, idx) => ({ idx, score: lexicalScore(question, `${s.title} ${s.text}`) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 4)
        .map((x) => x.idx);
    }

    const retrieved = rankedIndices.map((i) => segments[i]).filter(Boolean);
    const contextBlock = retrieved
      .map((s) => `[${s.startSec}s–${s.endSec}s | ${s.title}]\n${s.text}`)
      .join('\n\n');

    const recentHistory = history
      .slice(-4)
      .map((h) => `${h.role === 'user' ? 'Student' : 'Tutor'}: ${h.content}`)
      .join('\n');

    const interaction = await withRetry(() =>
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: `You are StudyFlow's grounded lecture tutor. Answer the student's question ONLY using the provided transcript excerpts. Do NOT invent outside facts. If the transcript does not cover the question, clearly say it is not mentioned in this lecture and set grounded=false. Format any mathematical formulas or symbols cleanly in LaTeX ($...$ inline, $$...$$ display). Always cite the exact timestampSec from the excerpts where each fact appears. Reply in ${language}.`,
        input: `Transcript Excerpts:\n${contextBlock}\n\n${recentHistory ? `Recent Conversation:\n${recentHistory}\n\n` : ''}Student Question: ${question}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              answer: { type: 'string' },
              grounded: { type: 'boolean' },
              citations: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    timestampSec: { type: 'integer' },
                    label: { type: 'string' },
                    excerpt: { type: 'string' },
                  },
                  required: ['timestampSec', 'label', 'excerpt'],
                },
              },
            },
            required: ['answer', 'grounded', 'citations'],
          },
        },
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
    );

    const parsed = safeParseJson<Record<string, unknown>>(interaction.output_text, {
      answer: 'Could not parse tutor response. Please try asking again.',
      grounded: false,
      citations: [],
    });
    res.json({ ...parsed, retrievalMode: usedEmbeddings ? 'gemini-embedding-2' : 'lexical' });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Explain This + Learning-Style Switch
app.post('/api/card/explain', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const question = String(req.body?.question || '');
    const answer = String(req.body?.answer || '');
    const topic = String(req.body?.topic || '');
    const style = String(req.body?.style || 'simple');
    const language = getLanguageName(req.body?.language);

    const styleMap: Record<string, string> = {
      simple: 'Explain this as simply as possible for a beginner in 3 short sentences.',
      analogy: 'Explain this using a memorable everyday real-world analogy.',
      example: 'Explain this with one crisp concrete worked example.',
      story: 'Turn this concept into a tiny, vivid 4-sentence story that makes it unforgettable.',
      bullets: 'Break this down into 3-5 ultra-scannable bullet takeaways.',
    };

    const interaction = await withRetry(() =>
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: `You are a clear, encouraging university tutor. Respond in ${language}. Keep the explanation concise and practical (no fluff). Format any math formulas cleanly in LaTeX ($...$ inline, $$...$$ display).`,
        input: `Topic: ${topic}\nQuestion: ${question}\nAnswer: ${answer}\n\nTask: ${styleMap[style] || styleMap.simple}`,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
    );
    res.json({ explanation: (interaction.output_text || '').trim(), style });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Weak-spot Rewrite & Adaptive Difficulty Follow-up
app.post('/api/card/rewrite', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const question = String(req.body?.question || '');
    const answer = String(req.body?.answer || '');
    const mode = req.body?.mode === 'harder' ? 'harder' : 'simpler';
    const language = getLanguageName(req.body?.language);

    const prompt =
      mode === 'harder'
        ? 'The student recalled this easily. Generate a harder "why" or "apply it" scenario question plus its concise answer.'
        : 'The student keeps forgetting this card. Rewrite a simpler memory hook, analogy, and gentler follow-up question.';

    const interaction = await withRetry(() =>
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: `Respond in ${language} as JSON.`,
        input: `Current Question: ${question}\nCurrent Answer: ${answer}\n\n${prompt}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              hint: { type: 'string' },
              newQuestion: { type: 'string' },
              newAnswer: { type: 'string' },
            },
            required: ['hint', 'newQuestion', 'newAnswer'],
          },
        },
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
    );
    res.json(safeParseJson(interaction.output_text, { hint: '', newQuestion: question, newAnswer: answer }));
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Confusion Detector ("I'm lost")
app.post('/api/lecture/confused', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const timestampSec = Number(req.body?.timestampSec || 0);
    const segmentText = String(req.body?.segmentText || '').slice(0, 2400);
    const topic = String(req.body?.topic || 'Current Lecture Moment');
    const studentNote = String(req.body?.studentNote || '').trim();
    const language = getLanguageName(req.body?.language);

    const interaction = await withRetry(() =>
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: `You are StudyFlow's Confusion Detector. A student just tapped "I'm lost" at a specific timestamp in a lecture. Use the transcript snippet around that moment to calmly clarify the idea, give an intuitive analogy, identify the prerequisite concept they likely missed, and offer one quick check question. Respond in ${language}.`,
        input: `Topic: ${topic}\nTimestamp: ${timestampSec}s\n${studentNote ? `What feels confusing: ${studentNote}\n` : ''}Transcript around this moment:\n${segmentText}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              simplerExplanation: { type: 'string' },
              analogy: { type: 'string' },
              missingPrerequisite: { type: 'string' },
              quickCheckQuestion: { type: 'string' },
            },
            required: ['simplerExplanation', 'analogy', 'missingPrerequisite', 'quickCheckQuestion'],
          },
        },
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
    );
    res.json(
      safeParseJson(interaction.output_text, {
        simplerExplanation: '',
        analogy: '',
        missingPrerequisite: '',
        quickCheckQuestion: '',
      }),
    );
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Teach-it-back Mode (Feynman Technique)
app.post('/api/lecture/teach-back', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const concept = String(req.body?.concept || '');
    const referenceAnswer = String(req.body?.referenceAnswer || '');
    const studentExplanation = String(req.body?.studentExplanation || '').trim();
    const language = getLanguageName(req.body?.language);

    if (!studentExplanation) {
      res.status(400).json({ error: 'Please type or record your explanation first.' });
      return;
    }

    const interaction = await withRetry(() =>
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: `You evaluate student explanations using the Feynman Technique. Be honest, constructive, and specific. Respond in ${language}.`,
        input: `Concept: ${concept}\nReference Lecture Content: ${referenceAnswer}\n\nStudent's Own Explanation:\n${studentExplanation}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              score: { type: 'integer', description: '0 to 100 understanding score.' },
              strengths: { type: 'array', items: { type: 'string' } },
              missingPoints: { type: 'array', items: { type: 'string' } },
              misconceptions: { type: 'array', items: { type: 'string' } },
              feynmanSummary: { type: 'string', description: 'Ideal crisp 2-sentence simple explanation.' },
            },
            required: ['score', 'strengths', 'missingPoints', 'misconceptions', 'feynmanSummary'],
          },
        },
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
    );
    res.json(
      safeParseJson(interaction.output_text, {
        score: 0,
        strengths: [],
        missingPoints: [],
        misconceptions: [],
        feynmanSummary: '',
      }),
    );
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Single-speaker Voice Recall Read-Aloud (gemini-3.8-flash-lite-tts)
app.post('/api/voice/speak', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const text = String(req.body?.text || '').trim().slice(0, 600);
    if (!text) {
      res.status(400).json({ error: 'Missing text to speak.' });
      return;
    }
    const langCode = req.body?.language === 'ta' ? 'ta-IN' : req.body?.language === 'hi' ? 'hi-IN' : 'en-US';
    const interaction = await withRetry(() =>
      audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text,
            annotations: [
              {
                type: 'speech_metadata',
                style: 'Warm, clear university study tutor asking a recall question',
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [{ language: langCode, voice: 'Kore' }],
        },
        store: false,
      }),
    );

    const audio = interaction.output_audio;
    if (!audio?.data) {
      res.status(502).json({ error: 'No audio returned from speech model.' });
      return;
    }
    res.json({
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
      model: 'gemini-3.8-flash-lite-tts',
    });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Voice Recall Answer Grading
app.post('/api/voice/grade', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const question = String(req.body?.question || '');
    const expectedAnswer = String(req.body?.expectedAnswer || '');
    const spokenTranscript = String(req.body?.spokenTranscript || '').trim();
    const language = getLanguageName(req.body?.language);

    const interaction = await withRetry(() =>
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: `Grade the student's spoken flashcard recall concisely and fairly. Respond in ${language}.`,
        input: `Question: ${question}\nExpected Answer: ${expectedAnswer}\nStudent Spoken Answer: ${spokenTranscript}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              score: { type: 'integer' },
              verdict: { type: 'string', enum: ['knew', 'partial', 'forgot'] },
              feedback: { type: 'string' },
              missedKeyPoints: { type: 'array', items: { type: 'string' } },
            },
            required: ['score', 'verdict', 'feedback', 'missedKeyPoints'],
          },
        },
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
    );
    res.json(
      safeParseJson(interaction.output_text, {
        score: 0,
        verdict: 'partial',
        feedback: '',
        missedKeyPoints: [],
      }),
    );
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Dual-Speaker Audio Revision Podcast (gemini-helium script + gemini-3.8-flash-tts)
app.post('/api/podcast/generate', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const title = String(req.body?.title || 'Lecture Recap');
    const summary = String(req.body?.summary || '');
    const weakTopics = (Array.isArray(req.body?.weakTopics) ? req.body.weakTopics : []) as string[];
    const keyTerms = (Array.isArray(req.body?.keyTerms) ? req.body.keyTerms : []) as string[];

    const scriptRes = await withRetry(() =>
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: `Write a crisp, engaging 8-turn dual-speaker revision podcast dialogue between Alex (bright enthusiastic host) and Sam (sharp insightful co-host) recapping a university lecture for commuting students. Focus extra time on weak topics. Include occasional natural audio cues like <breath> or |mhm| sparingly. Return STRICT JSON.`,
        input: `Lecture: ${title}\nSummary: ${summary}\nKey Terms: ${keyTerms.slice(0, 10).join(', ')}\nWeak Topics to emphasize: ${weakTopics.slice(0, 5).join(', ') || 'all core concepts'}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              lines: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    speaker: { type: 'string', enum: ['Alex', 'Sam'] },
                    text: { type: 'string' },
                  },
                  required: ['speaker', 'text'],
                },
              },
            },
            required: ['lines'],
          },
        },
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
    );

    const parsedScript = safeParseJson<{ lines: Array<{ speaker: 'Alex' | 'Sam'; text: string }> }>(
      scriptRes.output_text,
      { lines: [] },
    );
    const lines = (parsedScript.lines || []).slice(0, 10);

    const ttsRes = await withRetry(() =>
      audioAi.interactions.create({
        model: 'gemini-3.8-flash-tts',
        input: lines.map((l) => ({
          type: 'text' as const,
          text: `${l.speaker}: ${l.text}`,
          annotations: [
            {
              type: 'speech_metadata' as const,
              speaker: l.speaker,
              style:
                l.speaker === 'Alex'
                  ? 'Enthusiastic, bright podcast host'
                  : 'Calm, articulate study co-host',
            },
          ],
        })),
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: {
            speakers: [
              { speaker: 'Alex', voice: 'Puck' },
              { speaker: 'Sam', voice: 'Kore' },
            ],
          },
        },
        store: false,
      }),
    );

    const audio = ttsRes.output_audio;
    res.json({
      script: lines,
      audioBase64: audio?.data || null,
      mimeType: audio?.mime_type || 'audio/wav',
      model: 'gemini-3.8-flash-tts',
    });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Multilingual Translation (English / Tamil / Hindi)
app.post('/api/lecture/translate', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const targetLang = ['en', 'ta', 'hi'].includes(req.body?.targetLang) ? req.body.targetLang : 'ta';
    const langName = getLanguageName(targetLang);
    const summary = String(req.body?.summary || '');
    const cards = (Array.isArray(req.body?.cards) ? req.body.cards : []).slice(0, 20) as Array<{
      id: string;
      topic: string;
      question: string;
      answer: string;
    }>;

    const interaction = await withRetry(() =>
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: `Translate this study deck accurately into natural, student-friendly ${langName}. Preserve technical terms in parentheses when helpful for exam clarity. Return strict JSON keeping each card's exact id.`,
        input: JSON.stringify({ summary, cards }),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              cards: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    topic: { type: 'string' },
                    question: { type: 'string' },
                    answer: { type: 'string' },
                  },
                  required: ['id', 'topic', 'question', 'answer'],
                },
              },
            },
            required: ['summary', 'cards'],
          },
        },
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
    );

    res.json({ targetLang, ...safeParseJson(interaction.output_text, { summary, cards }) });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Practice Test Short-Answer Grader
app.post('/api/quiz/grade', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const prompt = String(req.body?.prompt || '');
    const expectedAnswer = String(req.body?.expectedAnswer || '');
    const userAnswer = String(req.body?.userAnswer || '').trim();

    const interaction = await withRetry(() =>
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: 'Grade a short-answer exam response fairly and concisely.',
        input: `Question: ${prompt}\nExpected: ${expectedAnswer}\nStudent: ${userAnswer}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              correct: { type: 'boolean' },
              score: { type: 'integer' },
              feedback: { type: 'string' },
            },
            required: ['correct', 'score', 'feedback'],
          },
        },
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
    );
    res.json(safeParseJson(interaction.output_text, { correct: false, score: 0, feedback: '' }));
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Exam Predictor (paste syllabus or past papers)
app.post('/api/exam/predict', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const syllabus = String(req.body?.syllabus || '').trim().slice(0, 6000);
    const lectureTopics = (Array.isArray(req.body?.lectureTopics) ? req.body.lectureTopics : []) as string[];
    const weakTopics = (Array.isArray(req.body?.weakTopics) ? req.body.weakTopics : []) as string[];

    if (!syllabus) {
      res.status(400).json({ error: 'Please paste a syllabus or past exam paper text.' });
      return;
    }

    const interaction = await withRetry(() =>
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: 'Analyze the syllabus/past papers against the student\'s lecture topics and weak spots. Rank the top 6-8 exam topics by likely importance and suggest focused revision minutes.',
        input: `Syllabus / Past Papers:\n${syllabus}\n\nStudent Lecture Topics: ${lectureTopics.join(', ')}\nStudent Weak Topics: ${weakTopics.join(', ') || 'None yet'}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              overallStrategy: { type: 'string' },
              predictions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    topic: { type: 'string' },
                    priority: { type: 'string', enum: ['high', 'medium', 'low'] },
                    likelihoodScore: { type: 'integer' },
                    rationale: { type: 'string' },
                    recommendedMinutes: { type: 'integer' },
                  },
                  required: ['topic', 'priority', 'likelihoodScore', 'rationale', 'recommendedMinutes'],
                },
              },
            },
            required: ['overallStrategy', 'predictions'],
          },
        },
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
    );
    res.json(safeParseJson(interaction.output_text, { overallStrategy: '', predictions: [] }));
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Study Timetable & Exam-Date Planner
app.post('/api/planner/generate', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const subjects = (Array.isArray(req.body?.subjects) ? req.body.subjects : []) as Array<{
      id: string;
      name: string;
      examDate?: string;
      weakCount: number;
      dueCount: number;
    }>;
    const dailyHours = Math.max(0.5, Math.min(12, Number(req.body?.dailyHours || 2)));
    const bestStudyHour = Number(req.body?.bestStudyHour ?? 19);

    if (subjects.length === 0) {
      res.status(400).json({ error: 'Add at least one subject first.' });
      return;
    }

    const interaction = await withRetry(() =>
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: 'Create a balanced 7-day weekly exam study timetable (Mon through Sun). Allocate more hours to subjects with closer exam dates and higher weak-card counts. Keep daily total near dailyHours. Return strict JSON.',
        input: JSON.stringify({ subjects, dailyHours, bestStudyHour }),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              advice: { type: 'string' },
              blocks: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    day: { type: 'string', enum: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] },
                    subjectName: { type: 'string' },
                    subjectId: { type: 'string' },
                    focusTopic: { type: 'string' },
                    hours: { type: 'number' },
                    cardsTarget: { type: 'integer' },
                  },
                  required: ['day', 'subjectName', 'focusTopic', 'hours', 'cardsTarget'],
                },
              },
            },
            required: ['advice', 'blocks'],
          },
        },
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
    );

    res.json(safeParseJson(interaction.output_text, { advice: '', blocks: [] }));
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Sanitize AI-generated SVG diagrams so they render safely with zero XSS risk
function sanitizeEducationalSvg(raw: string): string | null {
  const match = raw.match(/<svg[\s\S]*?<\/svg>/i);
  if (!match) return null;
  let svg = match[0]
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<embed[\s\S]*?>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:href|xlink:href)\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*')/gi, '')
    .replace(/javascript:/gi, '');

  if (!/xmlns\s*=/i.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!/viewBox\s*=/i.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg viewBox="0 0 800 460"');
  }
  return svg;
}

// Educational Visual Diagram Generator (fast SVG diagrams for theory, flowcharts, math plots, architectures)
app.post('/api/lecture/visual', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const concept = String(req.body?.concept || '').trim().slice(0, 240);
    const lectureTitle = String(req.body?.lectureTitle || '').trim().slice(0, 180);
    const context = String(req.body?.context || '').trim().slice(0, 1600);
    const diagramType = ['auto', 'flowchart', 'math_plot', 'concept_map', 'comparison', 'architecture'].includes(
      String(req.body?.diagramType || ''),
    )
      ? String(req.body?.diagramType)
      : 'auto';

    if (!concept) {
      res.status(400).json({ error: 'Enter a topic or concept to visualize.' });
      return;
    }

    const typeGuidance: Record<string, string> = {
      auto: 'Choose the single clearest educational visual layout (flowchart, labeled graph/axes, block architecture, comparison diagram, or concept diagram).',
      flowchart: 'Create a clean left-to-right or top-to-bottom step flowchart with rounded boxes, directional arrows with arrowhead markers, and brief action labels.',
      math_plot: 'Create a crisp coordinate plane with labeled X/Y axes, tick marks, clean plotted curve(s)/vectors using SVG <path>, shaded area or slope triangle if relevant, and clear formula labels using Unicode math symbols (×, ÷, ∂, ∑, ∫, θ, λ, √, ²).',
      concept_map: 'Create a clean central hub with 4-6 labeled concept nodes connected by curved lines, showing relationship verbs along edges.',
      comparison: 'Create a crisp two-column side-by-side visual comparison with header bars, aligned rows, visual badges, and key takeaway footer.',
      architecture: 'Create a layered technical/system block diagram with color-coded modules, directional data-flow arrows, and clear annotations.',
    };

    const interaction = await withRetry(() =>
      withTimeout(
        ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          system_instruction: `You are an expert textbook illustrator and educator. Produce a crisp, publication-grade educational SVG diagram. Output ONLY valid raw JSON (no markdown fences) with shape: {"title":"Short title","caption":"1 concise sentence explaining what the visual shows","svg":"<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 800 460\\">...</svg>"}.\n\nDesign rules for the SVG:\n- Crisp white/light background rect (#FFFFFF or #F8FAFC) covering 0 0 800 460\n- Generous padding (at least 36px from edges); NO overlapping text or clipped labels\n- Cohesive academic palette: Deep Teal #0F4C5C, Soft Teal #EBF3F5, Amber #D97706, Emerald #047857, Slate #1E293B, Muted #475467, Border #CBD5E1\n- Use system sans-serif font (font-family="system-ui, -apple-system, sans-serif"), readable sizes (title 20px bold, labels 13-15px, notes 11-12px)\n- Define arrow markers inside <defs> when drawing arrows\n- Never use <script>, <foreignObject>, external links, or <image>\n- ${typeGuidance[diagramType]}`,
          input: `Lecture: ${lectureTitle}\nConcept to visualize: ${concept}\n${context ? `Lecture Context:\n${context}` : ''}`,
          store: false,
        }),
        22000,
        'Visual diagram generation',
      ),
    );

    const parsed = safeParseJson<{ title?: string; caption?: string; svg?: string }>(
      interaction.output_text,
      {},
    );
    const cleanSvg = sanitizeEducationalSvg(parsed.svg || interaction.output_text || '');
    if (!cleanSvg) {
      res.status(502).json({ error: 'Could not generate a clean visual diagram for this concept. Try phrasing it slightly simpler.' });
      return;
    }

    res.json({
      title: String(parsed.title || concept).trim().slice(0, 120),
      caption: String(parsed.caption || `Visual diagram explaining ${concept}.`).trim().slice(0, 260),
      svg: cleanSvg,
      diagramType,
    });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Enrich an existing lecture's Mind Map with rich theory summaries, LaTeX formulas, exam key points & related terms
app.post('/api/lecture/mindmap/enrich', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const title = String(req.body?.title || 'Lecture').slice(0, 180);
    const summary = String(req.body?.summary || '').slice(0, 2000);
    const keyTerms = (Array.isArray(req.body?.keyTerms) ? req.body.keyTerms : []).slice(0, 20);
    const segments = (Array.isArray(req.body?.segments) ? req.body.segments : []).slice(0, 10) as Array<{
      title?: string;
      summary?: string;
      startSec?: number;
      text?: string;
    }>;
    const topics = (Array.isArray(req.body?.topics) ? req.body.topics : []).slice(0, 10);
    const language = getLanguageName(req.body?.language);

    const segContext = segments
      .map((s) => `[${s.startSec ?? 0}s | ${s.title || 'Part'}] ${(s.summary || s.text || '').slice(0, 420)}`)
      .join('\n');

    const interaction = await withRetry(() =>
      withTimeout(
        ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          system_instruction: `You build rich academic concept mind maps in ${language}. Output ONLY valid raw JSON (no markdown fences) matching:\n{"nodes":[{"id":"root","label":"Core Title","topic":"","level":0,"theory":"2 crisp sentences summarizing the central idea","formula":"Optional core LaTeX formula (no $ signs) or empty string","keyPoint":"Key exam takeaway","timestampSec":0,"keyTerms":["term1","term2"]}],"edges":[{"from":"root","to":"n1"}]}\n\nCreate 1 root node (level 0) and 5 to 8 well-structured branch nodes (level 1, optionally level 2 for sub-concepts) covering the lecture's most important ideas. Use accurate LaTeX (escaped as \\\\ inside JSON, NO surrounding $ signs) in "formula" whenever mathematics/equations/laws apply. Keep label concise (max 24 chars) and topic matching the lecture's flashcard topics when possible.`,
          input: `Lecture: ${title}\nSummary: ${summary}\nExisting topics: ${topics.join(', ')}\nKey terms: ${keyTerms.join(', ')}\nSegments:\n${segContext}`,
          store: false,
        }),
        20000,
        'Mind map enrichment',
      ),
    );

    const parsed = safeParseJson<{
      nodes?: Array<Record<string, unknown>>;
      edges?: Array<{ from: string; to: string }>;
    }>(interaction.output_text, {});

    const cleanNodes = (Array.isArray(parsed.nodes) ? parsed.nodes : []).slice(0, 12).map((n, idx) => ({
      id: String(n.id || `n_${idx}`).slice(0, 40),
      label: String(n.label || `Concept ${idx}`).slice(0, 40),
      topic: String(n.topic ?? '').slice(0, 80),
      level: Math.max(0, Math.min(2, Number(n.level) || (idx === 0 ? 0 : 1))),
      theory: String(n.theory || '').slice(0, 450),
      formula: String(n.formula || '').replace(/^\$\$?|\$\$?$/g, '').trim().slice(0, 200),
      keyPoint: String(n.keyPoint || '').slice(0, 260),
      timestampSec: Math.max(0, Math.round(Number(n.timestampSec) || 0)),
      keyTerms: (Array.isArray(n.keyTerms) ? n.keyTerms : [])
        .map((t) => String(t || '').trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 5),
    }));

    const cleanEdges = (Array.isArray(parsed.edges) ? parsed.edges : [])
      .filter((e) => e && e.from && e.to)
      .slice(0, 20)
      .map((e) => ({ from: String(e.from), to: String(e.to) }));

    if (cleanNodes.length === 0) {
      res.status(502).json({ error: 'Could not enrich mind map. Please try again.' });
      return;
    }

    res.json({ mindMap: { nodes: cleanNodes, edges: cleanEdges } });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Beginner-friendly concept explainer: plain-English guide, analogy, steps, math formula, mini mind map & diagram type
app.post('/api/concept/explain-visual', async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const concept = String(req.body?.concept || '').trim().slice(0, 220);
    const lectureTitle = String(req.body?.lectureTitle || '').trim().slice(0, 180);
    const context = String(req.body?.context || '').trim().slice(0, 2200);
    const language = getLanguageName(req.body?.language);

    if (!concept) {
      res.status(400).json({ error: 'Enter a concept or topic to explain.' });
      return;
    }

    const interaction = await withRetry(() =>
      withTimeout(
        ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          system_instruction: `You are a clear, friendly teacher explaining a concept to a beginner in ${language}. Output ONLY compact valid JSON (no markdown fences):\n{"headline":"6-9 word plain takeaway","simpleExplanation":"2 short jargon-free sentences ($...$ for inline math)","analogy":"1 memorable everyday analogy","steps":["Step 1 ...","Step 2 ...","Step 3 ..."],"formula":"LaTeX formula without $ or empty string","example":"1 brief concrete example ($...$ for math)","commonMistake":"1 common mistake to avoid","recommendedDiagramType":"auto|flowchart|math_plot|concept_map|comparison|architecture"}\nEscape LaTeX backslashes as \\\\ in JSON.`,
          input: `Concept: ${concept}\n${lectureTitle ? `Lecture: ${lectureTitle}\n` : ''}${context ? `Context:\n${context.slice(0, 1200)}` : ''}`,
          store: false,
        }),
        22000,
        'Concept visual explanation',
      ),
    );

    const parsed = safeParseJson<Record<string, unknown>>(interaction.output_text, {});
    const allowedTypes = ['auto', 'flowchart', 'math_plot', 'concept_map', 'comparison', 'architecture'];

    const headline = String(parsed.headline || `Understanding ${concept} simply`).slice(0, 160);
    const simpleExplanation = String(parsed.simpleExplanation || '').slice(0, 800);
    const analogy = String(parsed.analogy || '').slice(0, 450);
    const steps = (Array.isArray(parsed.steps) ? parsed.steps : [])
      .map((s) => String(s || '').trim().slice(0, 260))
      .filter(Boolean)
      .slice(0, 5);
    const formula = String(parsed.formula || '').replace(/^\$\$?|\$\$?$/g, '').trim().slice(0, 220);
    const example = String(parsed.example || '').slice(0, 500);
    const commonMistake = String(parsed.commonMistake || '').slice(0, 320);

    if (!simpleExplanation) {
      res.status(502).json({ error: 'Could not generate a simple explanation. Please try again.' });
      return;
    }

    // Build a complete, clean 7-node concept mind map deterministically (zero duplicate tokens, instant response)
    const nodes: Array<{
      id: string;
      label: string;
      role: 'core' | 'meaning' | 'analogy' | 'step' | 'formula' | 'example' | 'mistake' | 'term';
      detail: string;
      formula?: string;
    }> = [
      { id: 'core', label: concept.slice(0, 26), role: 'core', detail: headline },
      { id: 'm1', label: 'Simple Meaning', role: 'meaning', detail: simpleExplanation },
    ];
    if (analogy) nodes.push({ id: 'm2', label: 'Everyday Analogy', role: 'analogy', detail: analogy });
    if (steps.length > 0) {
      nodes.push({ id: 'm3', label: 'How It Works', role: 'step', detail: steps.join(' → ') });
    }
    if (formula) {
      nodes.push({ id: 'm4', label: 'Key Formula', role: 'formula', detail: 'Core mathematical rule to remember:', formula });
    }
    if (example) nodes.push({ id: 'm5', label: 'Quick Example', role: 'example', detail: example });
    if (commonMistake) nodes.push({ id: 'm6', label: 'Watch Out', role: 'mistake', detail: commonMistake });

    const edges = nodes
      .filter((n) => n.id !== 'core')
      .map((n) => ({ from: 'core', to: n.id }));

    res.json({
      concept,
      headline,
      simpleExplanation,
      analogy,
      steps,
      formula,
      example,
      commonMistake,
      recommendedDiagramType: allowedTypes.includes(String(parsed.recommendedDiagramType))
        ? String(parsed.recommendedDiagramType)
        : 'auto',
      nodes,
      edges,
    });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

/* =========================================================================
 * REAL-TIME MOBILE API v1 (Android / Kotlin / Flutter / Retrofit ready)
 * Protected by: Security Headers, Attack Probe Filter, Rate Limits,
 * Scoped SHA-256 Hashed Bearer Tokens (timing-safe), & Firebase ID Auth
 * ========================================================================= */

// Public API health & shield readiness
app.get('/api/v1/health', (_req, res) => {
  res.json({
    ok: true,
    apiVersion: '1.0.0',
    platform: 'StudyFlow Real-Time Mobile API',
    auth: ['Bearer sf_live_<token>', 'X-API-Key: sf_live_<token>', 'Firebase ID Token (RS256)'],
    security: {
      hashedTokens: 'SHA-256 (timing-safe verify)',
      rateLimiting: 'Per-IP & per-token sliding window',
      attackShield: 'Headers, path-traversal, query-probe, prototype-pollution & strict URL allowlist',
      secretsPolicy: 'GEMINI_API_KEY stays strictly server-side',
    },
    scopes: ALLOWED_SCOPES,
    timestamp: new Date().toISOString(),
  });
});

// Public machine-readable endpoint reference for Android developers
app.get('/api/v1/docs', (req, res) => {
  const base = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
  res.json({
    openapi: '3.1.0',
    info: { title: 'StudyFlow Mobile API', version: '1.0.0' },
    baseUrl: `${base.replace(/\/$/, '')}/api/v1`,
    authentication: {
      type: 'http',
      scheme: 'bearer',
      description: 'Generate a scoped sf_live_... token from the Mobile & API page in StudyFlow.',
    },
    endpoints: [
      { method: 'GET', path: '/api/v1/health', auth: 'none', description: 'Check API health & security shield status.' },
      { method: 'GET', path: '/api/v1/me', auth: 'scope:read', description: 'Verify your token, scopes, expiry, and remaining usage.' },
      { method: 'POST', path: '/api/v1/youtube/preview', auth: 'scope:read', body: { url: 'https://youtu.be/...' }, description: 'Fetch real-time YouTube metadata (allowlist validated).' },
      { method: 'POST', path: '/api/v1/explain', auth: 'scope:explain', body: { concept: 'Chain Rule', lectureTitle: 'Calculus', language: 'en' }, description: 'Get plain-English explanation, analogy, steps, LaTeX formula & 7-node mind map.' },
      { method: 'POST', path: '/api/v1/stream/explain', auth: 'scope:explain', body: { concept: 'Chain Rule', lectureTitle: 'Calculus' }, description: 'Real-time Server-Sent Events (SSE) stream pushing explanation, steps & mind map live.' },
      { method: 'POST', path: '/api/v1/visual', auth: 'scope:visual', body: { concept: 'Chain Rule', diagramType: 'flowchart' }, description: 'Generate a sanitized labeled educational SVG diagram.' },
      { method: 'POST', path: '/api/v1/ingest', auth: 'scope:ingest', body: { url: 'https://youtu.be/...', transcript: 'optional', language: 'en' }, description: 'Generate timestamped flashcards, summary, theory segments & mind map from a lecture.' },
    ],
  });
});

// Token management (requires signed-in Firebase user ID token)
app.get('/api/v1/tokens', requireFirebaseAuth, (req, res) => {
  const user = (req as express.Request & { authUser?: { uid: string } }).authUser!;
  res.json({ tokens: listUserTokens(user.uid) });
});

app.post('/api/v1/tokens', tokenMgmtLimiter, requireFirebaseAuth, (req, res) => {
  try {
    const user = (req as express.Request & { authUser?: { uid: string } }).authUser!;
    const label = String(req.body?.label || 'Android Phone').trim().slice(0, 60);
    const rawScopes = Array.isArray(req.body?.scopes) ? req.body.scopes : ['read', 'explain', 'visual', 'ingest'];
    const scopes = rawScopes.filter((s: unknown): s is ApiScope => typeof s === 'string' && ALLOWED_SCOPES.includes(s as ApiScope));
    const expiresInDays = Number(req.body?.expiresInDays || 30);
    const rateLimitPerMin = Number(req.body?.rateLimitPerMin || 60);

    const created = createMobileApiToken({
      ownerUid: user.uid,
      label,
      scopes,
      expiresInDays,
      rateLimitPerMin,
    });
    logSecurityEvent('token_created', req.path, getClientIp(req), `Created token "${created.meta.label}" (${created.meta.scopes.join(',')})`);
    res.status(201).json({
      token: created.token, // Shown once! Server only keeps SHA-256 hash.
      meta: created.meta,
      warning: 'Copy this token now — it will not be shown again.',
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create API token.' });
  }
});

app.delete('/api/v1/tokens/:id', tokenMgmtLimiter, requireFirebaseAuth, (req, res) => {
  const user = (req as express.Request & { authUser?: { uid: string } }).authUser!;
  const tokenId = String(req.params.id || '').slice(0, 64);
  if (!/^tok_[a-f0-9]{16}$/.test(tokenId)) {
    res.status(400).json({ error: 'Invalid token identifier.' });
    return;
  }
  const ok = revokeUserToken(user.uid, tokenId);
  if (!ok) {
    res.status(404).json({ error: 'Token not found.' });
    return;
  }
  logSecurityEvent('token_revoked', req.path, getClientIp(req), `Revoked token ${tokenId.slice(0, 10)}…`);
  res.json({ ok: true, revokedId: tokenId });
});

// Live Security Shield telemetry for signed-in users
app.get('/api/v1/security/events', requireFirebaseAuth, (req, res) => {
  const user = (req as express.Request & { authUser?: { uid: string } }).authUser!;
  const summary = getSecuritySummary();
  const myTokens = listUserTokens(user.uid);
  res.json({
    stats: {
      ...summary.stats,
      myActiveTokens: myTokens.filter((t) => !t.revoked && t.expiresAt > Date.now()).length,
    },
    events: summary.events,
  });
});

// Verify token live from Android app
app.get('/api/v1/me', requireMobileApiScope('read'), (req, res) => {
  const ctx = (req as express.Request & { apiCtx?: AuthedApiContext }).apiCtx!;
  res.json({
    ok: true,
    authType: ctx.kind,
    label: ctx.label || 'Firebase Session',
    prefix: ctx.prefix || null,
    scopes: ctx.scopes,
    rateLimitPerMin: ctx.rateLimitPerMin,
    requestCount: ctx.requestCount || 1,
    expiresAt: ctx.expiresAt ? new Date(ctx.expiresAt).toISOString() : null,
  });
});

// Real-time YouTube preview (strict allowlist SSRF defense)
app.post('/api/v1/youtube/preview', requireMobileApiScope('read'), async (req, res) => {
  try {
    const rawUrl = String(req.body?.url || '').trim().slice(0, 300);
    const youtubeId = parseSafeYouTubeId(rawUrl);
    if (!youtubeId) {
      logSecurityEvent('invalid_url', req.path, getClientIp(req), 'Rejected non-YouTube URL in /api/v1/youtube/preview');
      res.status(400).json({ error: 'Only valid YouTube video URLs or 11-character IDs are accepted.' });
      return;
    }
    const meta = await fetchYouTubeOEmbed(youtubeId);
    res.json({
      youtubeId,
      title: meta.title,
      channelTitle: meta.channelTitle,
      thumbnailUrl: meta.thumbnailUrl,
      watchUrl: `https://www.youtube.com/watch?v=${youtubeId}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${youtubeId}?rel=0`,
    });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Real-time concept explanation + mind map for Android
app.post('/api/v1/explain', requireMobileApiScope('explain'), async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const concept = String(req.body?.concept || '').trim().slice(0, 220);
    const lectureTitle = String(req.body?.lectureTitle || '').trim().slice(0, 180);
    const context = String(req.body?.context || '').trim().slice(0, 1400);
    const language = getLanguageName(req.body?.language);
    if (!concept) {
      res.status(400).json({ error: 'Provide a "concept" string to explain.' });
      return;
    }

    const interaction = await withRetry(() =>
      withTimeout(
        ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          system_instruction: `You are a clear, friendly teacher explaining a concept to a beginner in ${language}. Output ONLY compact valid JSON (no markdown fences):\n{"headline":"6-9 word plain takeaway","simpleExplanation":"2 short jargon-free sentences ($...$ for inline math)","analogy":"1 memorable everyday analogy","steps":["Step 1 ...","Step 2 ...","Step 3 ..."],"formula":"LaTeX formula without $ or empty string","example":"1 brief concrete example ($...$ for math)","commonMistake":"1 common mistake to avoid","recommendedDiagramType":"auto|flowchart|math_plot|concept_map|comparison|architecture"}\nEscape LaTeX backslashes as \\\\ in JSON.`,
          input: `Concept: ${concept}\n${lectureTitle ? `Lecture: ${lectureTitle}\n` : ''}${context ? `Context:\n${context}` : ''}`,
          store: false,
        }),
        22000,
        'Mobile API explanation',
      ),
    );

    const parsed = safeParseJson<Record<string, unknown>>(interaction.output_text, {});
    const headline = String(parsed.headline || `Understanding ${concept} simply`).slice(0, 160);
    const simpleExplanation = String(parsed.simpleExplanation || '').slice(0, 800);
    const analogy = String(parsed.analogy || '').slice(0, 450);
    const steps = (Array.isArray(parsed.steps) ? parsed.steps : [])
      .map((s) => String(s || '').trim().slice(0, 260))
      .filter(Boolean)
      .slice(0, 5);
    const formula = String(parsed.formula || '').replace(/^\$\$?|\$\$?$/g, '').trim().slice(0, 220);
    const example = String(parsed.example || '').slice(0, 500);
    const commonMistake = String(parsed.commonMistake || '').slice(0, 320);
    if (!simpleExplanation) {
      res.status(502).json({ error: 'Could not generate explanation. Please retry.' });
      return;
    }

    const nodes = [
      { id: 'core', label: concept.slice(0, 26), role: 'core', detail: headline },
      { id: 'm1', label: 'Simple Meaning', role: 'meaning', detail: simpleExplanation },
      ...(analogy ? [{ id: 'm2', label: 'Everyday Analogy', role: 'analogy', detail: analogy }] : []),
      ...(steps.length ? [{ id: 'm3', label: 'How It Works', role: 'step', detail: steps.join(' → ') }] : []),
      ...(formula ? [{ id: 'm4', label: 'Key Formula', role: 'formula', detail: 'Core formula:', formula }] : []),
      ...(example ? [{ id: 'm5', label: 'Quick Example', role: 'example', detail: example }] : []),
      ...(commonMistake ? [{ id: 'm6', label: 'Watch Out', role: 'mistake', detail: commonMistake }] : []),
    ];
    const edges = nodes.filter((n) => n.id !== 'core').map((n) => ({ from: 'core', to: n.id }));

    res.json({ concept, headline, simpleExplanation, analogy, steps, formula, example, commonMistake, nodes, edges });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Real-time Server-Sent Events (SSE) stream for live Android UI updates
app.post('/api/v1/stream/explain', requireMobileApiScope('explain'), async (req, res) => {
  if (!ensureApiKey(res)) return;
  const concept = String(req.body?.concept || '').trim().slice(0, 220);
  const lectureTitle = String(req.body?.lectureTitle || '').trim().slice(0, 180);
  const language = getLanguageName(req.body?.language);
  if (!concept) {
    res.status(400).json({ error: 'Provide a "concept" string to stream.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  sendEvent('status', { stage: 'connecting', message: `Preparing real-time explanation for "${concept}"...` });

  try {
    const interaction = await withRetry(() =>
      withTimeout(
        ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          system_instruction: `You are a clear, friendly teacher explaining a concept to a beginner in ${language}. Output ONLY compact valid JSON (no markdown fences):\n{"headline":"6-9 word plain takeaway","simpleExplanation":"2 short jargon-free sentences ($...$ for math)","analogy":"1 everyday analogy","steps":["Step 1 ...","Step 2 ...","Step 3 ..."],"formula":"LaTeX without $ or empty string","example":"1 brief example ($...$ for math)","commonMistake":"1 common mistake"}`,
          input: `Concept: ${concept}\n${lectureTitle ? `Lecture: ${lectureTitle}` : ''}`,
          store: false,
        }),
        22000,
        'Real-time SSE explanation',
      ),
    );

    const parsed = safeParseJson<Record<string, unknown>>(interaction.output_text, {});
    const headline = String(parsed.headline || `Understanding ${concept}`).slice(0, 160);
    const simpleExplanation = String(parsed.simpleExplanation || '').slice(0, 800);
    const analogy = String(parsed.analogy || '').slice(0, 450);
    const steps = (Array.isArray(parsed.steps) ? parsed.steps : []).map((s) => String(s || '').slice(0, 260)).filter(Boolean).slice(0, 5);
    const formula = String(parsed.formula || '').replace(/^\$\$?|\$\$?$/g, '').trim().slice(0, 220);
    const example = String(parsed.example || '').slice(0, 500);
    const commonMistake = String(parsed.commonMistake || '').slice(0, 320);

    sendEvent('headline', { concept, headline });
    sendEvent('guide', { simpleExplanation, analogy, steps, formula, example, commonMistake });
    const nodes = [
      { id: 'core', label: concept.slice(0, 26), role: 'core', detail: headline },
      { id: 'm1', label: 'Meaning', role: 'meaning', detail: simpleExplanation },
      ...(analogy ? [{ id: 'm2', label: 'Analogy', role: 'analogy', detail: analogy }] : []),
      ...(formula ? [{ id: 'm4', label: 'Formula', role: 'formula', detail: 'Key rule', formula }] : []),
      ...(example ? [{ id: 'm5', label: 'Example', role: 'example', detail: example }] : []),
    ];
    sendEvent('mindmap', { nodes, edges: nodes.filter((n) => n.id !== 'core').map((n) => ({ from: 'core', to: n.id })) });
    sendEvent('done', { ok: true, timestamp: Date.now() });
  } catch (err) {
    const f = formatError(err);
    sendEvent('error', { error: f.message });
  } finally {
    res.end();
  }
});

// Real-time sanitized SVG visual diagram for Android
app.post('/api/v1/visual', requireMobileApiScope('visual'), async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const concept = String(req.body?.concept || '').trim().slice(0, 240);
    const lectureTitle = String(req.body?.lectureTitle || '').trim().slice(0, 180);
    const diagramType = ['auto', 'flowchart', 'math_plot', 'concept_map', 'comparison', 'architecture'].includes(
      String(req.body?.diagramType || ''),
    )
      ? String(req.body?.diagramType)
      : 'auto';
    if (!concept) {
      res.status(400).json({ error: 'Provide a "concept" string to visualize.' });
      return;
    }

    const interaction = await withRetry(() =>
      withTimeout(
        ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          system_instruction: `You are an expert textbook illustrator. Output ONLY raw JSON (no markdown fences): {"title":"Short title","caption":"1 concise sentence","svg":"<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 800 460\\">...</svg>"}. Clean light background #F8FAFC, Deep Teal #0F4C5C, Amber #D97706, Emerald #047857, no <script>, no <foreignObject>, no external links. Style: ${diagramType}.`,
          input: `Lecture: ${lectureTitle}\nConcept: ${concept}`,
          store: false,
        }),
        22000,
        'Mobile API visual generation',
      ),
    );
    const parsed = safeParseJson<{ title?: string; caption?: string; svg?: string }>(interaction.output_text, {});
    const cleanSvg = sanitizeEducationalSvg(parsed.svg || interaction.output_text || '');
    if (!cleanSvg) {
      res.status(502).json({ error: 'Could not generate a clean visual diagram.' });
      return;
    }
    res.json({
      title: String(parsed.title || concept).slice(0, 120),
      caption: String(parsed.caption || '').slice(0, 260),
      svg: cleanSvg,
      diagramType,
    });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Fast flashcard & study pack generator for Android
app.post('/api/v1/ingest', requireMobileApiScope('ingest'), async (req, res) => {
  if (!ensureApiKey(res)) return;
  try {
    const rawUrl = String(req.body?.url || '').trim().slice(0, 300);
    const transcript = String(req.body?.transcript || '').trim().slice(0, 12000);
    const language = getLanguageName(req.body?.language);
    let title = String(req.body?.title || 'Study Lecture').trim().slice(0, 160);
    let youtubeId: string | null = null;

    if (rawUrl) {
      youtubeId = parseSafeYouTubeId(rawUrl);
      if (!youtubeId) {
        logSecurityEvent('invalid_url', req.path, getClientIp(req), 'Rejected invalid YouTube URL in /api/v1/ingest');
        res.status(400).json({ error: 'Only valid YouTube URLs are permitted.' });
        return;
      }
      const meta = await fetchYouTubeOEmbed(youtubeId).catch(() => null);
      if (meta?.title) title = meta.title;
    } else if (!transcript) {
      res.status(400).json({ error: 'Provide either a YouTube "url" or "transcript" text.' });
      return;
    }

    const interaction = await withRetry(() =>
      withTimeout(
        ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          system_instruction: `Generate a concise study pack in ${language}. Output ONLY valid JSON (no fences):\n{"summary":"2-3 clear sentences","keyTerms":["t1","t2","t3","t4"],"cards":[{"topic":"Topic","question":"Question ($...$ for math)","answer":"Answer ($...$ for math)","difficulty":"easy|medium|hard","timestampSec":0}]}\nCreate 6 to 8 high-value flashcards.`,
          input: `Title: ${title}\n${youtubeId ? `YouTube ID: ${youtubeId}\n` : ''}${transcript ? `Transcript:\n${transcript.slice(0, 8000)}` : 'Infer the core educational concepts taught in a lecture with this exact title.'}`,
          store: false,
        }),
        24000,
        'Mobile API lecture ingest',
      ),
    );
    const parsed = safeParseJson<Record<string, unknown>>(interaction.output_text, {});
    const cards = (Array.isArray(parsed.cards) ? parsed.cards : []).slice(0, 12).map((c) => {
      const obj = (c || {}) as Record<string, unknown>;
      return {
        topic: String(obj.topic || 'Core Concept').slice(0, 80),
        question: String(obj.question || '').slice(0, 320),
        answer: String(obj.answer || '').slice(0, 600),
        difficulty: ['easy', 'medium', 'hard'].includes(String(obj.difficulty)) ? String(obj.difficulty) : 'medium',
        timestampSec: Math.max(0, Math.round(Number(obj.timestampSec) || 0)),
      };
    }).filter((c) => c.question && c.answer);

    res.json({
      title,
      youtubeId,
      summary: String(parsed.summary || '').slice(0, 800),
      keyTerms: (Array.isArray(parsed.keyTerms) ? parsed.keyTerms : []).map((t) => String(t).slice(0, 40)).slice(0, 12),
      cards,
    });
  } catch (err) {
    const f = formatError(err);
    res.status(f.status).json({ error: f.message });
  }
});

// Safe global error handler (never leaks internal stack traces or secrets)
app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled server error:', err instanceof Error ? err.message : String(err));
  logSecurityEvent('malformed_payload', req.path, getClientIp(req), 'Intercepted unexpected error safely');
  if (!res.headersSent) {
    res.status(500).json({ error: 'An unexpected server error occurred.' });
  }
});

// Mount Vite in dev, static dist in production
async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StudyFlow server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
