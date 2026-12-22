import React, { useState } from 'react';
import { FileAudio, ListVideo, Link2, Loader2, Upload, X } from 'lucide-react';
import type { CoverKey, Subject, SupportedLang } from '../types';
import { extractPlaylistId, extractYouTubeId } from '../lib/sm2';
import { YouTubePreviewCard } from './YouTubeQuickPreview';

interface AddLectureModalProps {
  open: boolean;
  onClose: () => void;
  subjects: Subject[];
  defaultSubjectId?: string;
  initialUrl?: string;
  onCreateSubject: (input: { name: string; coverKey: CoverKey; examDate?: string }) => Promise<Subject>;
  onIngestComplete: (payload: {
    subjectId: string;
    lecture: {
      title: string;
      sourceUrl?: string;
      youtubeId?: string;
      channelTitle?: string;
      durationSec?: number;
      summary: string;
      transcriptSource: 'captions' | 'web_grounded' | 'transcribe' | 'manual';
      language: SupportedLang;
      keyTerms: string[];
      segments: Array<{ index: number; title: string; summary: string; startSec: number; endSec: number; text: string }>;
      mindMap?: { nodes: Array<{ id: string; label: string; topic: string; level: number }>; edges: Array<{ from: string; to: string }> };
    };
    cards: Array<{
      topic: string;
      question: string;
      answer: string;
      difficulty: 'easy' | 'medium' | 'hard';
      timestampSec: number;
      misconception?: string;
      distractors?: string[];
    }>;
    suggestedResources: Array<{ title: string; note?: string }>;
  }) => Promise<void>;
}

export function AddLectureModal({
  open,
  onClose,
  subjects,
  defaultSubjectId,
  initialUrl = '',
  onCreateSubject,
  onIngestComplete,
}: AddLectureModalProps) {
  const [mode, setMode] = useState<'youtube' | 'audio' | 'text'>('youtube');
  const [url, setUrl] = useState(initialUrl);
  const [titleHint, setTitleHint] = useState('');
  const [manualTranscript, setManualTranscript] = useState('');
  const [language, setLanguage] = useState<SupportedLang>('en');
  const [subjectId, setSubjectId] = useState(defaultSubjectId || subjects[0]?.id || '');
  const [newSubjectName, setNewSubjectName] = useState('');
  const [newSubjectExam, setNewSubjectExam] = useState('');
  const [newSubjectCover, setNewSubjectCover] = useState<CoverKey>('cs');
  const [creatingSubject, setCreatingSubject] = useState(subjects.length === 0);

  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const [needsFallback, setNeedsFallback] = useState(false);
  const [playlistVideos, setPlaylistVideos] = useState<Array<{ youtubeId: string; title: string; url: string }>>([]);
  const [audioFileName, setAudioFileName] = useState('');

  React.useEffect(() => {
    if (open && initialUrl) {
      setMode('youtube');
      setUrl(initialUrl);
    }
  }, [open, initialUrl]);

  React.useEffect(() => {
    if (open && !subjectId && subjects[0]?.id) {
      setSubjectId(subjects[0].id);
      setCreatingSubject(false);
    }
  }, [open, subjectId, subjects]);

  if (!open) return null;

  const formatFriendlyError = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err || 'Something went wrong while creating the deck.');
    if (raw.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(raw) as { error?: string; operationType?: string };
        if (parsed.error?.includes('permission') || parsed.error?.includes('PERMISSION_DENIED')) {
          return 'Could not save the generated deck to your account. Please sign out, sign back in with Google, and try again.';
        }
        return parsed.error || 'Could not save your study deck. Please try again.';
      } catch {
        return 'Could not create the study deck. Please try again.';
      }
    }
    return raw;
  };

  const ensureSubjectId = async (): Promise<string> => {
    const existsInList = Boolean(subjectId) && subjects.some((s) => s.id === subjectId);
    if (creatingSubject || !existsInList) {
      if (!creatingSubject && subjects[0]?.id) {
        setSubjectId(subjects[0].id);
        return subjects[0].id;
      }
      const name = newSubjectName.trim() || 'General Studies';
      const created = await onCreateSubject({
        name,
        coverKey: newSubjectCover,
        examDate: newSubjectExam || undefined,
      });
      setSubjectId(created.id);
      setCreatingSubject(false);
      return created.id;
    }
    return subjectId;
  };

  const handlePlaylistLookup = async () => {
    setError('');
    setBusy(true);
    setStage('Loading playlist videos...');
    try {
      const res = await fetch('/api/youtube/playlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load playlist.');
      setPlaylistVideos(data.videos || []);
      if ((data.videos || []).length === 0) {
        setError('No public videos found in that playlist link.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Playlist lookup failed.');
    } finally {
      setBusy(false);
      setStage('');
    }
  };

  const runIngest = async (override?: {
    url?: string;
    transcript?: string;
    title?: string;
    source?: 'transcribe' | 'manual';
  }) => {
    setError('');
    setNeedsFallback(false);
    setBusy(true);
    setStage(
      override?.source === 'transcribe'
        ? 'Structuring transcribed audio into flashcards...'
        : 'Watching video & generating timestamped flashcards...',
    );

    try {
      const targetSubjectId = await ensureSubjectId();
      const targetUrl = override?.url ?? (mode === 'youtube' ? url.trim() : '');
      const targetTranscript = override?.transcript ?? manualTranscript.trim();

      if (mode === 'youtube' && !targetTranscript && extractPlaylistId(targetUrl) && !extractYouTubeId(targetUrl)) {
        setBusy(false);
        await handlePlaylistLookup();
        return;
      }

      const timer = setTimeout(() => {
        setStage('Finalizing original flashcards, mind map, and quiz distractors...');
      }, 4500);

      const res = await fetch('/api/lecture/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: targetUrl,
          manualTranscript: targetTranscript,
          titleHint: override?.title ?? titleHint.trim(),
          language,
          transcriptSource: override?.source || 'manual',
        }),
      });
      clearTimeout(timer);

      const rawResponse = await res.text();
      let data: Record<string, unknown> = {};
      try {
        data = rawResponse ? (JSON.parse(rawResponse) as Record<string, unknown>) : {};
      } catch {
        throw new Error(
          res.status === 504 || res.status === 502
            ? 'The video took too long to process. Please click Generate Study Deck once more to retry.'
            : 'Unexpected server response. Please try again in a moment.',
        );
      }
      if (!res.ok) {
        throw new Error(String(data.error || 'Failed to generate lecture deck.'));
      }

      if (data.needsTranscript) {
        setNeedsFallback(true);
        const meta = data.metadata as { title?: string } | undefined;
        if (meta?.title) setTitleHint(meta.title);
        setError(String(data.message || 'Captions were unavailable. Upload audio or paste notes below.'));
        return;
      }

      const generatedCards = Array.isArray(data.cards) ? data.cards : [];
      if (generatedCards.length === 0) {
        throw new Error('No flashcards were generated for this video. Please try another link or paste a transcript.');
      }

      setStage('Saving deck to your library...');
      await onIngestComplete({
        subjectId: targetSubjectId,
        lecture: data.lecture as Parameters<typeof onIngestComplete>[0]['lecture'],
        cards: generatedCards as Parameters<typeof onIngestComplete>[0]['cards'],
        suggestedResources: (Array.isArray(data.suggestedResources)
          ? data.suggestedResources
          : []) as Parameters<typeof onIngestComplete>[0]['suggestedResources'],
      });
      setUrl('');
      setTitleHint('');
      setManualTranscript('');
      setPlaylistVideos([]);
      setAudioFileName('');
      onClose();
    } catch (err) {
      setError(formatFriendlyError(err));
    } finally {
      setBusy(false);
      setStage('');
    }
  };

  const handleAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 18 * 1024 * 1024) {
      setError('Please choose an audio clip under 18 MB.');
      return;
    }
    setError('');
    setAudioFileName(file.name);
    setBusy(true);
    setStage('Transcribing lecture audio with Gemini 3.5 Transcribe...');
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const comma = result.indexOf(',');
          resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.onerror = () => reject(new Error('Could not read audio file.'));
        reader.readAsDataURL(file);
      });

      const res = await fetch('/api/audio/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64: base64, mimeType: file.type || 'audio/mp3' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Transcription failed.');
      const transcriptText = String(data.transcript || '');
      if (transcriptText.length < 40) {
        throw new Error('The audio clip was too short or unclear to transcribe.');
      }
      setManualTranscript(transcriptText);
      if (!titleHint) {
        setTitleHint(file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' '));
      }
      await runIngest({
        transcript: transcriptText,
        title: titleHint || file.name.replace(/\.[^/.]+$/, ''),
        source: 'transcribe',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audio transcription failed.');
      setBusy(false);
      setStage('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Add lecture">
      <div className="bg-white border border-[#E4E7EC] rounded-xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-semibold text-[#101828]">Add a lecture</h2>
            <p className="mt-1 text-sm text-[#475467]">
              Paste a YouTube lecture or playlist link, upload audio, or paste notes to build a complete study deck.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-[#667085] hover:text-[#101828] rounded-lg transition-colors"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Source mode selector */}
        <div className="mt-5 flex items-center gap-1 p-1 bg-[#F2F4F7] rounded-lg">
          <button
            type="button"
            onClick={() => { setMode('youtube'); setError(''); }}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'youtube' ? 'bg-white text-[#101828] shadow-xs' : 'text-[#475467] hover:text-[#101828]'
            }`}
          >
            <Link2 className="w-4 h-4" />
            YouTube URL
          </button>
          <button
            type="button"
            onClick={() => { setMode('audio'); setError(''); }}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'audio' ? 'bg-white text-[#101828] shadow-xs' : 'text-[#475467] hover:text-[#101828]'
            }`}
          >
            <FileAudio className="w-4 h-4" />
            Audio File
          </button>
          <button
            type="button"
            onClick={() => { setMode('text'); setError(''); }}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'text' ? 'bg-white text-[#101828] shadow-xs' : 'text-[#475467] hover:text-[#101828]'
            }`}
          >
            <ListVideo className="w-4 h-4" />
            Transcript
          </button>
        </div>

        <div className="mt-5 space-y-4">
          {/* Subject picker */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-medium text-[#101828]">Subject</label>
              {subjects.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCreatingSubject(!creatingSubject)}
                  className="text-xs font-medium text-[#0F4C5C] hover:underline"
                >
                  {creatingSubject ? 'Choose existing' : '+ New subject'}
                </button>
              )}
            </div>

            {creatingSubject ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={newSubjectName}
                  onChange={(e) => setNewSubjectName(e.target.value)}
                  placeholder="e.g., Operating Systems"
                  className="sm:col-span-2 px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg focus:outline-none focus:border-[#0F4C5C]"
                />
                <select
                  value={newSubjectCover}
                  onChange={(e) => setNewSubjectCover(e.target.value as CoverKey)}
                  className="px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg bg-white"
                >
                  <option value="cs">Computing</option>
                  <option value="physics">Physics</option>
                  <option value="bio">Biology</option>
                  <option value="default">General</option>
                </select>
                <input
                  type="date"
                  value={newSubjectExam}
                  onChange={(e) => setNewSubjectExam(e.target.value)}
                  className="sm:col-span-3 px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg"
                  aria-label="Exam date (optional)"
                />
              </div>
            ) : (
              <select
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg bg-white"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Language selector */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-[#101828] mb-1.5">Flashcard language</label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as SupportedLang)}
                className="w-full px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg bg-white"
              >
                <option value="en">English</option>
                <option value="ta">Tamil (தமிழ்)</option>
                <option value="hi">Hindi (हिन्दी)</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-[#101828] mb-1.5">Title (optional)</label>
              <input
                type="text"
                value={titleHint}
                onChange={(e) => setTitleHint(e.target.value)}
                placeholder="Auto-detected from YouTube"
                className="w-full px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg"
              />
            </div>
          </div>

          {mode === 'youtube' && (
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-[#101828] mb-1.5">YouTube lecture or playlist link</label>
                <input
                  type="text"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && url.trim() && !busy) {
                      e.preventDefault();
                      void runIngest();
                    }
                  }}
                  placeholder="https://www.youtube.com/watch?v=... or playlist URL"
                  className="w-full px-3 py-2.5 text-sm border border-[#E4E7EC] rounded-lg"
                />
              </div>
              {extractYouTubeId(url) && (
                <YouTubePreviewCard
                  url={url}
                  compact
                  onMetaLoaded={(meta) => {
                    if (meta && !titleHint) setTitleHint(meta.title);
                  }}
                />
              )}
              {playlistVideos.length > 0 && (
                <div className="mt-3 border border-[#E4E7EC] rounded-lg divide-y divide-[#E4E7EC] max-h-48 overflow-y-auto">
                  {playlistVideos.map((v) => (
                    <div key={v.youtubeId} className="flex items-center justify-between gap-3 px-3 py-2.5">
                      <span className="text-sm text-[#101828] truncate">{v.title}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => runIngest({ url: v.url, title: v.title })}
                        className="px-3 py-1 text-xs font-medium bg-[#0F4C5C] text-white rounded-md hover:bg-[#0B3A47] whitespace-nowrap shrink-0"
                      >
                        Import
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {mode === 'audio' && (
            <label className="block border border-dashed border-[#CBD5E1] rounded-xl p-6 text-center cursor-pointer hover:border-[#0F4C5C] transition-colors bg-[#F7F8FA]">
              <Upload className="w-6 h-6 mx-auto text-[#0F4C5C]" />
              <p className="mt-2 text-sm font-medium text-[#101828]">
                {audioFileName || 'Upload lecture audio (MP3, WAV, M4A, WebM)'}
              </p>
              <p className="mt-1 text-xs text-[#667085]">
                Transcribed automatically with Gemini 3.5 Transcribe · Up to 18 MB
              </p>
              <input
                type="file"
                accept="audio/*,video/mp4,video/webm"
                onChange={handleAudioUpload}
                className="hidden"
                disabled={busy}
              />
            </label>
          )}

          {(mode === 'text' || needsFallback) && (
            <div>
              <label className="block text-sm font-medium text-[#101828] mb-1.5">
                {needsFallback ? 'Paste transcript notes as fallback' : 'Lecture transcript or notes'}
              </label>
              <textarea
                value={manualTranscript}
                onChange={(e) => setManualTranscript(e.target.value)}
                rows={6}
                placeholder="[00:00] Paste timestamped captions or lecture notes here..."
                className="w-full px-3 py-2.5 text-sm border border-[#E4E7EC] rounded-lg resize-y"
              />
            </div>
          )}

          {error && (
            <p className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          {busy && stage && (
            <div className="flex items-center gap-2.5 text-sm text-[#0F4C5C] bg-[#EBF3F5] rounded-lg px-3 py-2.5">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{stage}</span>
            </div>
          )}
        </div>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="px-4 py-2 text-sm font-medium text-[#475467] hover:text-[#101828] transition-colors"
          >
            Cancel
          </button>
          {mode !== 'audio' && (
            <button
              type="button"
              disabled={busy || (mode === 'youtube' && !url.trim() && !manualTranscript.trim()) || (mode === 'text' && manualTranscript.trim().length < 60)}
              onClick={() => runIngest()}
              className="px-5 py-2 text-sm font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {busy ? 'Building deck...' : 'Generate Study Deck'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
