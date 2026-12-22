import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  HelpCircle,
  Loader2,
  Mic,
  MicOff,
  Play,
  RefreshCw,
  RotateCw,
  Volume2,
  Wand2,
} from 'lucide-react';
import type { Flashcard, LearningStyle, SupportedLang } from '../types';
import { formatDueLabel, formatTimestamp, isCardMastered, isCardWeak, type ReviewQuality } from '../lib/sm2';
import { MathText } from './MathText';

interface FlashcardStageProps {
  cards: Flashcard[];
  language: SupportedLang;
  onReview: (card: Flashcard, quality: ReviewQuality) => Promise<void>;
  onJumpToTimestamp: (seconds: number) => void;
  onCardRewriteSaved: (cardId: string, patch: { rewrittenHint?: string; question?: string; answer?: string }) => Promise<void>;
  filterTopic?: string | null;
  onClearFilter?: () => void;
  onlyWeak?: boolean;
}

const STYLE_LABELS: Array<{ id: LearningStyle; label: string }> = [
  { id: 'simple', label: 'Simple' },
  { id: 'analogy', label: 'Analogy' },
  { id: 'example', label: 'Example' },
  { id: 'story', label: 'Story' },
  { id: 'bullets', label: 'Bullets' },
];

export function FlashcardStage({
  cards,
  language,
  onReview,
  onJumpToTimestamp,
  onCardRewriteSaved,
  filterTopic,
  onClearFilter,
  onlyWeak,
}: FlashcardStageProps) {
  const visibleCards = cards.filter((c) => {
    if (filterTopic && c.topic !== filterTopic) return false;
    if (onlyWeak && !isCardWeak(c)) return false;
    return true;
  });

  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [explainStyle, setExplainStyle] = useState<LearningStyle>('simple');
  const [explanation, setExplanation] = useState('');
  const [explainLoading, setExplainLoading] = useState(false);
  const [rewriteLoading, setRewriteLoading] = useState(false);
  const [voiceMode, setVoiceMode] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [recording, setRecording] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [voiceGrade, setVoiceGrade] = useState<{
    score: number;
    verdict: 'knew' | 'partial' | 'forgot';
    feedback: string;
    missedKeyPoints: string[];
  } | null>(null);
  const [localError, setLocalError] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    setIndex(0);
    setFlipped(false);
    setExplanation('');
    setVoiceTranscript('');
    setVoiceGrade(null);
  }, [filterTopic, onlyWeak, cards.length]);

  const card = visibleCards[index] || visibleCards[0];

  useEffect(() => {
    setFlipped(false);
    setExplanation('');
    setVoiceTranscript('');
    setVoiceGrade(null);
    setLocalError('');
  }, [card?.id]);

  // Keyboard shortcuts for fast review
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (!card) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        void handleGrade(Number(e.key) as ReviewQuality);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  if (!card) {
    return (
      <div className="bg-white border border-[#E4E7EC] rounded-xl p-8 text-center">
        <p className="text-sm text-[#475467]">No flashcards match this filter yet.</p>
        {onClearFilter && (
          <button
            type="button"
            onClick={onClearFilter}
            className="mt-3 text-sm font-medium text-[#0F4C5C] hover:underline"
          >
            Show all cards
          </button>
        )}
      </div>
    );
  }

  const statusText = isCardWeak(card)
    ? 'Weak Spot'
    : isCardMastered(card)
      ? 'Mastered'
      : card.reps > 0
        ? 'Reviewing'
        : 'New';

  const statusColor = isCardWeak(card)
    ? 'text-[#B91C1C]'
    : isCardMastered(card)
      ? 'text-[#047857]'
      : 'text-[#475467]';

  const handleGrade = async (quality: ReviewQuality) => {
    await onReview(card, quality);
    setFlipped(false);
    setIndex((i) => (i + 1) % visibleCards.length);
  };

  const handleExplain = async (style: LearningStyle) => {
    setExplainStyle(style);
    setExplainLoading(true);
    setLocalError('');
    try {
      const res = await fetch('/api/card/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: card.topic,
          question: card.question,
          answer: card.answer,
          style,
          language,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not generate explanation.');
      setExplanation(data.explanation || '');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Explain request failed.');
    } finally {
      setExplainLoading(false);
    }
  };

  const handleRewrite = async (mode: 'simpler' | 'harder') => {
    setRewriteLoading(true);
    setLocalError('');
    try {
      const res = await fetch('/api/card/rewrite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: card.question, answer: card.answer, mode, language }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Rewrite failed.');
      await onCardRewriteSaved(card.id, {
        rewrittenHint: data.hint,
        ...(mode === 'harder' || card.lapses >= 2
          ? { question: data.newQuestion || card.question, answer: data.newAnswer || card.answer }
          : {}),
      });
      setExplanation(data.hint || '');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not rewrite card.');
    } finally {
      setRewriteLoading(false);
    }
  };

  const handleSpeakQuestion = async () => {
    setSpeaking(true);
    setLocalError('');
    try {
      const res = await fetch('/api/voice/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: card.question, language }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Speech generation failed.');
      const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      audio.onended = () => setSpeaking(false);
      audio.onerror = () => setSpeaking(false);
      await audio.play();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not play spoken question.');
      setSpeaking(false);
    }
  };

  const startRecording = async () => {
    setLocalError('');
    setVoiceTranscript('');
    setVoiceGrade(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunksRef.current = [];
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: mr.mimeType || 'audio/webm' });
        await submitVoiceAnswer(blob);
      };
      mediaRecorderRef.current = mr;
      mr.start();
      setRecording(true);
    } catch {
      setLocalError('Microphone permission is needed for Voice Recall.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && recording) {
      mediaRecorderRef.current.stop();
      setRecording(false);
    }
  };

  const submitVoiceAnswer = async (blob: Blob) => {
    setVoiceBusy(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const str = String(reader.result || '');
          const idx = str.indexOf(',');
          resolve(idx >= 0 ? str.slice(idx + 1) : str);
        };
        reader.onerror = () => reject(new Error('Could not read recording.'));
        reader.readAsDataURL(blob);
      });

      const tRes = await fetch('/api/audio/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64: base64, mimeType: blob.type || 'audio/webm' }),
      });
      const tData = await tRes.json();
      if (!tRes.ok) throw new Error(tData.error || 'Voice transcription failed.');
      const spoken = String(tData.transcript || '');
      setVoiceTranscript(spoken);

      const gRes = await fetch('/api/voice/grade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: card.question,
          expectedAnswer: card.answer,
          spokenTranscript: spoken,
          language,
        }),
      });
      const gData = await gRes.json();
      if (!gRes.ok) throw new Error(gData.error || 'Answer grading failed.');
      setVoiceGrade(gData);
      setFlipped(true);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Voice recall failed.');
    } finally {
      setVoiceBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Compact toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-[#667085] tabular-nums">
          <span>Card {index + 1} of {visibleCards.length}</span>
          <span aria-hidden="true">·</span>
          <span className={`font-medium ${statusColor}`}>{statusText}</span>
          <span aria-hidden="true">·</span>
          <span>{formatDueLabel(card.nextDueAt)}</span>
          {filterTopic && (
            <>
              <span aria-hidden="true">·</span>
              <button type="button" onClick={onClearFilter} className="text-[#0F4C5C] hover:underline">
                Clear filter ({filterTopic})
              </button>
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setVoiceMode((v) => !v)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              voiceMode
                ? 'bg-[#0F4C5C] text-white border-[#0F4C5C]'
                : 'bg-white text-[#475467] border-[#E4E7EC] hover:text-[#101828]'
            }`}
          >
            Voice Recall
          </button>
          <button
            type="button"
            onClick={() => setIndex((i) => (i - 1 + visibleCards.length) % visibleCards.length)}
            className="p-1.5 text-[#475467] hover:text-[#101828] border border-[#E4E7EC] bg-white rounded-lg"
            aria-label="Previous card"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setIndex((i) => (i + 1) % visibleCards.length)}
            className="p-1.5 text-[#475467] hover:text-[#101828] border border-[#E4E7EC] bg-white rounded-lg"
            aria-label="Next card"
          >
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Flip Card */}
      <div className="flip-perspective h-[280px] sm:h-[300px]">
        <div
          className={`flip-inner cursor-pointer ${flipped ? 'is-flipped' : ''}`}
          onClick={() => setFlipped((f) => !f)}
          role="button"
          tabIndex={0}
          aria-label="Flip flashcard"
          onKeyDown={(e) => {
            if (e.key === 'Enter') setFlipped((f) => !f);
          }}
        >
          {/* Front */}
          <div className="flip-face bg-white border border-[#E4E7EC] rounded-xl p-6 sm:p-8 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2 text-xs text-[#667085]">
              <span className="truncate">{card.topic} · {card.difficulty}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onJumpToTimestamp(card.timestampSec);
                }}
                className="flex items-center gap-1 font-mono tabular-nums text-[#0F4C5C] hover:underline whitespace-nowrap shrink-0"
              >
                <Play className="w-3 h-3" />
                {formatTimestamp(card.timestampSec)}
              </button>
            </div>
            <MathText
              text={card.question}
              className="font-display text-xl sm:text-2xl font-semibold text-[#101828] leading-snug text-balance overflow-y-auto max-h-[175px]"
            />
            <div className="flex items-center justify-between text-xs text-[#667085]">
              <span>Tap card or press Space to reveal answer</span>
              <RotateCw className="w-4 h-4 shrink-0" />
            </div>
          </div>

          {/* Back */}
          <div className="flip-face flip-face-back bg-white border border-[#0F4C5C]/40 rounded-xl p-6 sm:p-8 flex flex-col justify-between overflow-y-auto">
            <div className="flex items-center justify-between gap-2 text-xs text-[#667085]">
              <span>Answer · {card.topic}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onJumpToTimestamp(card.timestampSec);
                }}
                className="flex items-center gap-1 font-mono tabular-nums text-[#0F4C5C] hover:underline whitespace-nowrap shrink-0"
              >
                <Play className="w-3 h-3" />
                Jump {formatTimestamp(card.timestampSec)}
              </button>
            </div>
            <div className="space-y-3 my-3">
              <MathText
                text={card.answer}
                className="text-base sm:text-lg text-[#101828] leading-relaxed font-medium"
              />
              {card.misconception && (
                <p className="text-xs text-[#B45309] leading-relaxed">
                  Watch out: <MathText text={card.misconception} inline />
                </p>
              )}
              {card.rewrittenHint && (
                <p className="text-xs text-[#0F4C5C] leading-relaxed">
                  Memory hook: <MathText text={card.rewrittenHint} inline />
                </p>
              )}
            </div>
            <div className="flex items-center justify-between text-xs text-[#667085] font-mono tabular-nums">
              <span>Ease {card.ease.toFixed(2)} · Reps {card.reps} · Lapses {card.lapses}</span>
              <span>Keys 1–4</span>
            </div>
          </div>
        </div>
      </div>

      {/* SM-2 Review Controls */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => handleGrade(1)}
          className="py-2.5 px-3 rounded-lg border border-[#FECACA] bg-white text-[#B91C1C] hover:bg-[#FEF2F2] text-sm font-medium transition-colors"
        >
          Forgot it
        </button>
        <button
          type="button"
          onClick={() => handleGrade(2)}
          className="py-2.5 px-3 rounded-lg border border-[#FDE68A] bg-white text-[#B45309] hover:bg-[#FFFBEB] text-sm font-medium transition-colors"
        >
          Hard
        </button>
        <button
          type="button"
          onClick={() => handleGrade(3)}
          className="py-2.5 px-3 rounded-lg bg-[#0F4C5C] text-white hover:bg-[#0B3A47] text-sm font-medium transition-colors"
        >
          Knew it
        </button>
        <button
          type="button"
          onClick={() => handleGrade(4)}
          className="py-2.5 px-3 rounded-lg border border-[#A7F3D0] bg-white text-[#047857] hover:bg-[#ECFDF5] text-sm font-medium transition-colors"
        >
          Easy
        </button>
      </div>

      {/* Voice Recall Panel */}
      {voiceMode && (
        <div className="bg-white border border-[#E4E7EC] rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-[#101828]">Voice Recall</h4>
              <p className="text-xs text-[#667085]">Listen to the prompt, answer out loud, and get AI grading.</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={speaking}
                onClick={handleSpeakQuestion}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E4E7EC] rounded-lg hover:bg-[#F2F4F7] transition-colors whitespace-nowrap"
              >
                <Volume2 className="w-3.5 h-3.5" />
                {speaking ? 'Speaking...' : 'Read aloud'}
              </button>
              <button
                type="button"
                disabled={voiceBusy}
                onClick={recording ? stopRecording : startRecording}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  recording
                    ? 'bg-[#B91C1C] text-white'
                    : 'bg-[#0F4C5C] text-white hover:bg-[#0B3A47]'
                }`}
              >
                {recording ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                {recording ? 'Stop & grade' : 'Record answer'}
              </button>
            </div>
          </div>

          {voiceBusy && (
            <div className="flex items-center gap-2 text-xs text-[#0F4C5C]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Transcribing with Gemini 3.5 Transcribe & grading recall...
            </div>
          )}
          {voiceTranscript && (
            <p className="text-xs text-[#475467]">
              <span className="font-medium text-[#101828]">You said:</span> {voiceTranscript}
            </p>
          )}
          {voiceGrade && (
            <div className="border-t border-[#E4E7EC] pt-3 space-y-1 text-sm">
              <p className="font-medium text-[#101828] tabular-nums">
                Score: {voiceGrade.score}/100 · {voiceGrade.verdict === 'knew' ? 'Strong recall' : voiceGrade.verdict === 'partial' ? 'Partial recall' : 'Needs review'}
              </p>
              <p className="text-xs text-[#475467]">{voiceGrade.feedback}</p>
              {voiceGrade.missedKeyPoints.length > 0 && (
                <p className="text-xs text-[#B45309]">
                  Missed: {voiceGrade.missedKeyPoints.join(' · ')}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Explain This + Learning-Style Switch + Adaptive Rewrite */}
      <div className="bg-white border border-[#E4E7EC] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1 p-0.5 bg-[#F2F4F7] rounded-lg">
            {STYLE_LABELS.map((s) => (
              <button
                key={s.id}
                type="button"
                disabled={explainLoading}
                onClick={() => handleExplain(s.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  explanation && explainStyle === s.id
                    ? 'bg-white text-[#101828] shadow-xs'
                    : 'text-[#475467] hover:text-[#101828]'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={rewriteLoading}
              onClick={() => handleRewrite('simpler')}
              className="flex items-center gap-1 text-xs font-medium text-[#475467] hover:text-[#0F4C5C] whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Simpler hook
            </button>
            <button
              type="button"
              disabled={rewriteLoading}
              onClick={() => handleRewrite('harder')}
              className="flex items-center gap-1 text-xs font-medium text-[#0F4C5C] hover:underline whitespace-nowrap"
            >
              <Wand2 className="w-3.5 h-3.5" />
              Challenge me
            </button>
          </div>
        </div>

        {(explainLoading || rewriteLoading) && (
          <div className="flex items-center gap-2 text-xs text-[#667085]">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Generating explanation...
          </div>
        )}

        {explanation && !explainLoading && (
          <div className="text-sm text-[#475467] leading-relaxed whitespace-pre-line border-t border-[#E4E7EC] pt-3">
            <MathText text={explanation} />
          </div>
        )}

        {!explanation && !explainLoading && !rewriteLoading && (
          <p className="text-xs text-[#667085] flex items-center gap-1.5">
            <HelpCircle className="w-3.5 h-3.5" />
            Select a learning style above for an instant “Explain this” breakdown, or rewrite tough cards.
          </p>
        )}

        {localError && <p className="text-xs text-[#B91C1C]">{localError}</p>}
      </div>
    </div>
  );
}
