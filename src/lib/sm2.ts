import type { Flashcard } from '../types';

export type ReviewQuality = 1 | 2 | 3 | 4;
// 1 = Forgot it (lapse), 2 = Hard, 3 = Knew it (Good), 4 = Easy

export interface SM2Result {
  ease: number;
  interval: number; // days
  reps: number;
  lapses: number;
  nextDueAt: number; // unix ms
  lastReviewedAt: number; // unix ms
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function calculateSM2(
  card: Pick<Flashcard, 'ease' | 'interval' | 'reps' | 'lapses'>,
  quality: ReviewQuality,
  now = Date.now(),
): SM2Result {
  // Map 1..4 button rating to SuperMemo-2 0..5 scale
  const qMap: Record<ReviewQuality, number> = {
    1: 1, // Forgot
    2: 3, // Hard
    3: 4, // Good / Knew it
    4: 5, // Easy
  };
  const q = qMap[quality];

  let ease = card.ease || 2.5;
  let interval = card.interval || 0;
  let reps = card.reps || 0;
  let lapses = card.lapses || 0;

  if (q < 3) {
    // Forgot it — reset reps and schedule review shortly (10 minutes in ms)
    reps = 0;
    interval = 0;
    lapses += 1;
    ease = Math.max(1.3, Number((ease - 0.2).toFixed(2)));
    return {
      ease,
      interval,
      reps,
      lapses,
      nextDueAt: now + 10 * 60 * 1000,
      lastReviewedAt: now,
    };
  }

  if (reps === 0) {
    interval = quality === 4 ? 3 : 1;
  } else if (reps === 1) {
    interval = quality === 4 ? 8 : 6;
  } else {
    const mult = quality === 2 ? 0.85 : quality === 4 ? 1.3 : 1.0;
    interval = Math.max(1, Math.round(interval * ease * mult));
  }

  reps += 1;
  ease = ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  ease = Math.min(3.5, Math.max(1.3, Number(ease.toFixed(2))));

  return {
    ease,
    interval,
    reps,
    lapses,
    nextDueAt: now + interval * DAY_MS,
    lastReviewedAt: now,
  };
}

export function isCardMastered(card: Pick<Flashcard, 'reps' | 'interval' | 'lapses' | 'ease'>): boolean {
  return card.reps >= 2 && card.interval >= 6 && card.ease >= 2.1;
}

export function isCardWeak(card: Pick<Flashcard, 'lapses' | 'ease' | 'reps'>): boolean {
  return card.lapses >= 1 || card.ease < 2.1;
}

export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatDueLabel(nextDueAt: number, now = Date.now()): string {
  const diff = nextDueAt - now;
  if (diff <= 0) return 'Due now';
  const mins = Math.round(diff / 60000);
  if (mins < 60) return `In ${mins}m`;
  const hours = Math.round(diff / 3600000);
  if (hours < 24) return `In ${hours}h`;
  const days = Math.round(diff / DAY_MS);
  return `In ${days}d`;
}

export function extractYouTubeId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;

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
    if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) return id;
    return null;
  } catch {
    const fallbackMatch = trimmed.match(/(?:v=|youtu\.be\/|\/shorts\/|\/live\/|\/embed\/)([a-zA-Z0-9_-]{11})/);
    return fallbackMatch ? fallbackMatch[1] : null;
  }
}

export function extractPlaylistId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (!['youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host)) return null;
    const list = u.searchParams.get('list');
    if (list && /^[a-zA-Z0-9_-]{10,64}$/.test(list)) return list;
    return null;
  } catch {
    return null;
  }
}

export function exportCardsToAnkiTSV(cards: Flashcard[], lectureTitle: string): string {
  const esc = (v: string) => v.replace(/\t/g, ' ').replace(/\r?\n/g, '<br>');
  return cards
    .map(
      (c) =>
        `${esc(c.question)}\t${esc(c.answer)}<br><small>${esc(lectureTitle)} · ${formatTimestamp(c.timestampSec)}</small>\t${esc(c.topic.replace(/\s+/g, '_'))}`,
    )
    .join('\n');
}

export function exportDeckToNotionMarkdown(
  title: string,
  summary: string,
  keyTerms: string[],
  cards: Flashcard[],
): string {
  const lines = [
    `# ${title}`,
    '',
    '## Summary',
    summary,
    '',
    '## Key Terms',
    ...keyTerms.map((t) => `- ${t}`),
    '',
    '## Flashcards',
    ...cards.flatMap((c) => [
      `### ${c.topic} (${formatTimestamp(c.timestampSec)})`,
      `**Q:** ${c.question}`,
      `**A:** ${c.answer}`,
      c.misconception ? `*Common misconception:* ${c.misconception}` : '',
      '',
    ]),
  ];
  return lines.join('\n');
}

export function computeTopicStats(cards: Flashcard[]) {
  const map = new Map<
    string,
    { topic: string; total: number; mastered: number; weak: number; lapses: number; avgEase: number; cards: Flashcard[] }
  >();
  for (const card of cards) {
    const entry = map.get(card.topic) || {
      topic: card.topic,
      total: 0,
      mastered: 0,
      weak: 0,
      lapses: 0,
      avgEase: 0,
      cards: [],
    };
    entry.total += 1;
    if (isCardMastered(card)) entry.mastered += 1;
    if (isCardWeak(card)) entry.weak += 1;
    entry.lapses += card.lapses;
    entry.avgEase += card.ease;
    entry.cards.push(card);
    map.set(card.topic, entry);
  }
  return Array.from(map.values()).map((e) => {
    const avgEase = e.total ? Number((e.avgEase / e.total).toFixed(2)) : 2.5;
    const masteryPct = e.total ? Math.round((e.mastered / e.total) * 100) : 0;
    const status: 'mastered' | 'reviewing' | 'weak' =
      e.weak > 0 && masteryPct < 60
        ? 'weak'
        : masteryPct >= 70
          ? 'mastered'
          : 'reviewing';
    return { ...e, avgEase, masteryPct, status };
  });
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}
