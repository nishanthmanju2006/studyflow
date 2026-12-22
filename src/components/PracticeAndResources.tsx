import React, { useMemo, useState } from 'react';
import { ExternalLink, Loader2, Play, Plus, Trash2 } from 'lucide-react';
import type { Flashcard, QuizQuestion, StudyResource } from '../types';
import { formatTimestamp, isSafeHttpUrl } from '../lib/sm2';
import { MathText } from './MathText';

/* ---------- Practice Test Mode (MCQs with Misconception Distractors + Short Answers) ---------- */
export function PracticeTestView({
  cards,
  onJumpToTimestamp,
}: {
  cards: Flashcard[];
  onJumpToTimestamp: (seconds: number) => void;
}) {
  const questions: QuizQuestion[] = useMemo(() => {
    return cards.slice(0, 10).map((c, idx) => {
      const hasDistractors = Array.isArray(c.distractors) && c.distractors.length >= 2;
      if (hasDistractors && idx % 3 !== 2) {
        const rawOpts = [c.answer, ...(c.distractors || []).slice(0, 3)];
        // Deterministic rotation by card index so options don't jump on re-render
        const shift = (idx + 1) % rawOpts.length;
        const rotated = rawOpts.map((_, i) => rawOpts[(i + shift) % rawOpts.length]);
        return {
          id: c.id,
          type: 'mcq',
          topic: c.topic,
          prompt: c.question,
          options: rotated,
          correctAnswer: c.answer,
          misconceptionNote: c.misconception || '',
          timestampSec: c.timestampSec,
        };
      }
      return {
        id: c.id,
        type: 'short',
        topic: c.topic,
        prompt: c.question,
        correctAnswer: c.answer,
        misconceptionNote: c.misconception || '',
        timestampSec: c.timestampSec,
      };
    });
  }, [cards]);

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [results, setResults] = useState<
    Record<string, { correct: boolean; score: number; feedback: string }>
  >({});
  const [gradingId, setGradingId] = useState<string | null>(null);

  const selectMcq = (q: QuizQuestion, opt: string) => {
    setAnswers((prev) => ({ ...prev, [q.id]: opt }));
    const correct = opt === q.correctAnswer;
    setResults((prev) => ({
      ...prev,
      [q.id]: {
        correct,
        score: correct ? 100 : 0,
        feedback: correct
          ? 'Correct. Good grasp of this concept.'
          : q.misconceptionNote
            ? `Watch out for this misconception: ${q.misconceptionNote}`
            : `Expected: ${q.correctAnswer}`,
      },
    }));
  };

  const gradeShort = async (q: QuizQuestion) => {
    const userAnswer = (answers[q.id] || '').trim();
    if (!userAnswer) return;
    setGradingId(q.id);
    try {
      const res = await fetch('/api/quiz/grade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: q.prompt,
          expectedAnswer: q.correctAnswer,
          userAnswer,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Grading failed.');
      setResults((prev) => ({
        ...prev,
        [q.id]: {
          correct: Boolean(data.correct),
          score: Number(data.score || 0),
          feedback: String(data.feedback || ''),
        },
      }));
    } catch (err) {
      setResults((prev) => ({
        ...prev,
        [q.id]: {
          correct: false,
          score: 0,
          feedback: err instanceof Error ? err.message : 'Unable to grade answer.',
        },
      }));
    } finally {
      setGradingId(null);
    }
  };

  const answeredCount = Object.keys(results).length;
  const correctCount = Object.values(results).filter((r) => r.correct).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-[#E4E7EC] rounded-xl px-5 py-4">
        <div>
          <h3 className="font-display text-lg font-semibold text-[#101828]">Practice test & misconception checks</h3>
          <p className="text-xs text-[#667085] mt-0.5">
            Multiple-choice distractors are crafted from common student mistakes, paired with AI-graded short answers.
          </p>
        </div>
        <div className="text-sm font-medium text-[#101828] tabular-nums">
          {correctCount}/{answeredCount} correct · {questions.length} questions
        </div>
      </div>

      {questions.map((q, idx) => {
        const res = results[q.id];
        return (
          <div key={q.id} className="bg-white border border-[#E4E7EC] rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs text-[#667085]">
              <span>
                Q{idx + 1} · {q.topic} · {q.type === 'mcq' ? 'Multiple choice' : 'Short answer'}
              </span>
              <button
                type="button"
                onClick={() => onJumpToTimestamp(q.timestampSec)}
                className="inline-flex items-center gap-1 font-mono tabular-nums text-[#0F4C5C] hover:underline"
              >
                <Play className="w-3 h-3" />
                {formatTimestamp(q.timestampSec)}
              </button>
            </div>
            <MathText text={q.prompt} className="text-sm font-medium text-[#101828] leading-relaxed" />

            {q.type === 'mcq' && q.options ? (
              <div className="grid gap-2">
                {q.options.map((opt) => {
                  const chosen = answers[q.id] === opt;
                  const isCorrectOpt = opt === q.correctAnswer;
                  let cls = 'border-[#E4E7EC] bg-white text-[#475467] hover:bg-[#F7F8FA]';
                  if (res) {
                    if (isCorrectOpt) cls = 'border-[#047857] bg-[#ECFDF5] text-[#065F46]';
                    else if (chosen) cls = 'border-[#B91C1C] bg-[#FEF2F2] text-[#991B1B]';
                  }
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => selectMcq(q, opt)}
                      className={`text-left text-sm px-3.5 py-2.5 border rounded-lg transition-colors ${cls}`}
                    >
                      <MathText text={opt} inline />
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={answers[q.id] || ''}
                  onChange={(e) => setAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
                  placeholder="Write your short answer..."
                  className="flex-1 px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg"
                />
                <button
                  type="button"
                  disabled={gradingId === q.id || !(answers[q.id] || '').trim()}
                  onClick={() => void gradeShort(q)}
                  className="px-4 py-2 text-sm font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] disabled:opacity-50 whitespace-nowrap"
                >
                  {gradingId === q.id ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Grading
                    </span>
                  ) : (
                    'Check answer'
                  )}
                </button>
              </div>
            )}

            {res && (
              <p className={`text-xs leading-relaxed ${res.correct ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>
                {res.correct ? 'Correct' : 'Needs review'} · <MathText text={res.feedback} inline />
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ---------- Resources & Student Notes ---------- */
export function ResourcesView({
  resources,
  onAddResource,
  onDeleteResource,
}: {
  resources: StudyResource[];
  onAddResource: (input: { title: string; url?: string; note?: string }) => Promise<void>;
  onDeleteResource: (id: string) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const safeUrl = url.trim() && isSafeHttpUrl(url) ? url.trim() : '';
    setSaving(true);
    try {
      await onAddResource({ title: title.trim(), url: safeUrl || undefined, note: note.trim() || undefined });
      setTitle('');
      setUrl('');
      setNote('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white border border-[#E4E7EC] rounded-xl p-6 space-y-6">
      <div>
        <h3 className="font-display text-lg font-semibold text-[#101828]">Resources & personal notes</h3>
        <p className="text-xs text-[#667085] mt-0.5">
          AI-suggested follow-up readings alongside your saved links and notes for this lecture.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="grid sm:grid-cols-2 gap-3 pb-5 border-b border-[#E4E7EC]">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Resource title or note heading"
          required
          className="px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg"
        />
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Optional link (https://...)"
          className="px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg"
        />
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          placeholder="Key takeaway or bookmark note..."
          className="sm:col-span-2 px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg"
        />
        <div className="sm:col-span-2 flex justify-end">
          <button
            type="submit"
            disabled={saving || !title.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            Save resource
          </button>
        </div>
      </form>

      <div className="divide-y divide-[#E4E7EC]">
        {resources.length === 0 ? (
          <p className="text-sm text-[#667085] py-4">No resources saved for this lecture yet.</p>
        ) : (
          resources.map((r) => (
            <div key={r.id} className="py-3.5 flex items-start justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 text-sm font-medium text-[#101828]">
                  <span className="truncate">{r.title}</span>
                  <span className="text-xs font-normal text-[#667085] shrink-0">
                    · {r.sourceType === 'ai' ? 'Suggested' : 'Saved note'}
                  </span>
                </div>
                {r.note && <p className="text-sm text-[#475467] leading-relaxed">{r.note}</p>}
                {r.url && isSafeHttpUrl(r.url) && (
                  <a
                    href={r.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-xs text-[#0F4C5C] hover:underline"
                  >
                    <ExternalLink className="w-3 h-3" />
                    {r.url}
                  </a>
                )}
              </div>
              <button
                type="button"
                onClick={() => void onDeleteResource(r.id)}
                className="p-1.5 text-[#667085] hover:text-[#B91C1C] transition-colors shrink-0"
                aria-label="Remove resource"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
