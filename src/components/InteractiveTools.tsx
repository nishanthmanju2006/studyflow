import React, { useMemo, useRef, useState } from 'react';
import { BookOpen, Download, Headphones, Lightbulb, Loader2, Mic, MicOff, Play, Sparkles, Volume2 } from 'lucide-react';
import type { Flashcard, Lecture, MindMapNode } from '../types';
import { computeTopicStats, formatTimestamp } from '../lib/sm2';
import { MathFormulaBlock, MathText } from './MathText';

/* ---------- Confusion Detector ("I'm lost") ---------- */
export function ConfusionPanel({
  lecture,
  currentSec,
  onClose,
}: {
  lecture: Lecture;
  currentSec: number;
  onClose: () => void;
}) {
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{
    simplerExplanation: string;
    analogy: string;
    missingPrerequisite: string;
    quickCheckQuestion: string;
  } | null>(null);

  const activeSeg =
    lecture.segments.find((s) => currentSec >= s.startSec && currentSec <= s.endSec) ||
    lecture.segments[0];

  const runCheck = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/lecture/confused', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timestampSec: currentSec,
          segmentText: activeSeg?.text || lecture.summary,
          topic: activeSeg?.title || lecture.title,
          studentNote: note,
          language: lecture.language,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not clarify this moment.');
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white border border-[#FDE68A] rounded-xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h4 className="font-display text-base font-semibold text-[#101828]">
            Confusion detector · {formatTimestamp(currentSec)}
          </h4>
          <p className="text-xs text-[#667085] mt-0.5">
            Segment: {activeSeg?.title || 'Overview'} — we’ll break down what’s happening right here and find any missing prerequisite.
          </p>
        </div>
        <button type="button" onClick={onClose} className="text-xs text-[#667085] hover:text-[#101828]">
          Dismiss
        </button>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Optional: what part tripped you up?"
          className="flex-1 px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg"
        />
        <button
          type="button"
          disabled={loading}
          onClick={runCheck}
          className="px-4 py-2 text-sm font-medium bg-[#B45309] text-white rounded-lg hover:bg-[#92400E] whitespace-nowrap disabled:opacity-50"
        >
          {loading ? 'Clarifying...' : 'Break this down'}
        </button>
      </div>

      {error && <p className="text-xs text-[#B91C1C]">{error}</p>}

      {result && (
        <div className="border-t border-[#E4E7EC] pt-4 grid sm:grid-cols-2 gap-4 text-sm">
          <div>
            <p className="text-xs font-medium text-[#667085] mb-1">Simpler explanation</p>
            <MathText text={result.simplerExplanation} className="text-[#101828] leading-relaxed" />
          </div>
          <div>
            <p className="text-xs font-medium text-[#667085] mb-1">Analogy</p>
            <MathText text={result.analogy} className="text-[#101828] leading-relaxed" />
          </div>
          <div>
            <p className="text-xs font-medium text-[#B45309] mb-1">Prerequisite you might need</p>
            <MathText text={result.missingPrerequisite} className="text-[#101828] leading-relaxed" />
          </div>
          <div>
            <p className="text-xs font-medium text-[#0F4C5C] mb-1">Quick check</p>
            <MathText text={result.quickCheckQuestion} className="text-[#101828] leading-relaxed" />
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Teach-It-Back Mode (Feynman Technique) ---------- */
export function TeachBackView({ lecture, cards }: { lecture: Lecture; cards: Flashcard[] }) {
  const [selectedCardId, setSelectedCardId] = useState(cards[0]?.id || '');
  const [text, setText] = useState('');
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<{
    score: number;
    strengths: string[];
    missingPoints: string[];
    misconceptions: string[];
    feynmanSummary: string;
  } | null>(null);

  const mrRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const selectedCard = cards.find((c) => c.id === selectedCardId) || cards[0];

  const evaluate = async (explanation: string) => {
    if (!selectedCard || !explanation.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/lecture/teach-back', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          concept: `${selectedCard.topic}: ${selectedCard.question}`,
          referenceAnswer: selectedCard.answer,
          studentExplanation: explanation,
          language: lecture.language,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not evaluate explanation.');
      setFeedback(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation failed.');
    } finally {
      setBusy(false);
    }
  };

  const toggleRecord = async () => {
    if (recording && mrRef.current) {
      mrRef.current.stop();
      setRecording(false);
      return;
    }
    setError('');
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
        setBusy(true);
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
              const s = String(reader.result || '');
              resolve(s.slice(s.indexOf(',') + 1));
            };
            reader.onerror = () => reject(new Error('Audio read error'));
            reader.readAsDataURL(blob);
          });
          const trRes = await fetch('/api/audio/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64: base64, mimeType: blob.type || 'audio/webm' }),
          });
          const trData = await trRes.json();
          if (!trRes.ok) throw new Error(trData.error || 'Transcription failed');
          setText(trData.transcript || '');
          await evaluate(trData.transcript || '');
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Voice transcription failed.');
          setBusy(false);
        }
      };
      mrRef.current = mr;
      mr.start();
      setRecording(true);
    } catch {
      setError('Allow microphone access to explain by voice.');
    }
  };

  if (!selectedCard) {
    return <p className="text-sm text-[#667085]">Generate flashcards first to practice Teach-it-back mode.</p>;
  }

  return (
    <div className="bg-white border border-[#E4E7EC] rounded-xl p-6 space-y-5">
      <div>
        <h3 className="font-display text-lg font-semibold text-[#101828]">Teach-it-back (Feynman technique)</h3>
        <p className="text-sm text-[#475467] mt-1">
          Explain a concept in your own words by voice or typing. StudyFlow checks what you nailed and what’s missing.
        </p>
      </div>

      <div>
        <label className="block text-xs font-medium text-[#667085] mb-1.5">Pick a concept</label>
        <select
          value={selectedCard.id}
          onChange={(e) => {
            setSelectedCardId(e.target.value);
            setFeedback(null);
            setText('');
          }}
          className="w-full px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg bg-white"
        >
          {cards.map((c) => (
            <option key={c.id} value={c.id}>
              {c.topic} — {c.question.slice(0, 72)}
            </option>
          ))}
        </select>
      </div>

      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        placeholder="Explain this concept as if teaching a friend who missed the lecture..."
        className="w-full px-3.5 py-2.5 text-sm border border-[#E4E7EC] rounded-lg resize-y"
      />

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy || !text.trim()}
          onClick={() => void evaluate(text)}
          className="px-4 py-2 text-sm font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] disabled:opacity-50"
        >
          {busy ? 'Evaluating...' : 'Check my explanation'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={toggleRecord}
          className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg border transition-colors ${
            recording
              ? 'bg-[#B91C1C] text-white border-[#B91C1C]'
              : 'bg-white text-[#101828] border-[#E4E7EC] hover:bg-[#F2F4F7]'
          }`}
        >
          {recording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          {recording ? 'Stop recording' : 'Explain by voice'}
        </button>
      </div>

      {error && <p className="text-xs text-[#B91C1C]">{error}</p>}

      {feedback && (
        <div className="border-t border-[#E4E7EC] pt-5 space-y-4">
          <div className="flex items-baseline gap-3">
            <span className="font-display text-3xl font-semibold tabular-nums text-[#0F4C5C]">
              {feedback.score}/100
            </span>
            <span className="text-sm text-[#475467]">understanding clarity</span>
          </div>
          <div className="grid sm:grid-cols-3 gap-4 text-sm">
            <div>
              <p className="text-xs font-medium text-[#047857] mb-1">What you nailed</p>
              <ul className="space-y-1 text-[#475467]">
                {feedback.strengths.map((s, i) => <li key={i}>• {s}</li>)}
              </ul>
            </div>
            <div>
              <p className="text-xs font-medium text-[#B45309] mb-1">Missing details</p>
              <ul className="space-y-1 text-[#475467]">
                {feedback.missingPoints.map((s, i) => <li key={i}>• {s}</li>)}
              </ul>
            </div>
            <div>
              <p className="text-xs font-medium text-[#B91C1C] mb-1">Misconceptions</p>
              <ul className="space-y-1 text-[#475467]">
                {feedback.misconceptions.length > 0
                  ? feedback.misconceptions.map((s, i) => <li key={i}>• {s}</li>)
                  : <li>None spotted</li>}
              </ul>
            </div>
          </div>
          <div className="bg-[#F7F8FA] rounded-lg p-3.5 text-sm text-[#101828]">
            <span className="font-medium">Crisp recap: </span>
            {feedback.feynmanSummary}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Rich Mind Map & Knowledge Gap Map ---------- */
export function KnowledgeGapMap({
  lecture,
  cards,
  onSelectTopic,
  onJumpToTimestamp,
  onCreateVisual,
  onMindMapUpdated,
}: {
  lecture: Lecture;
  cards: Flashcard[];
  onSelectTopic: (topic: string) => void;
  onJumpToTimestamp?: (sec: number) => void;
  onCreateVisual?: (topic: string) => void;
  onMindMapUpdated?: (nextMap: NonNullable<Lecture['mindMap']>) => Promise<void>;
}) {
  const topicStats = useMemo(() => computeTopicStats(cards), [cards]);
  const [enriching, setEnriching] = useState(false);
  const [enrichError, setEnrichError] = useState('');

  const nodes: MindMapNode[] = useMemo(() => {
    const rawNodes = lecture.mindMap?.nodes || [];
    if (rawNodes.length > 0) return rawNodes;
    return [
      {
        id: 'root',
        label: lecture.title.slice(0, 26),
        topic: '',
        level: 0,
        theory: lecture.summary,
        keyTerms: lecture.keyTerms.slice(0, 5),
        timestampSec: 0,
      },
      ...topicStats.slice(0, 8).map((t, i) => {
        const seg = lecture.segments.find(
          (s) =>
            s.title.toLowerCase().includes(t.topic.toLowerCase()) ||
            t.topic.toLowerCase().includes(s.title.toLowerCase()),
        );
        return {
          id: `t_${i}`,
          label: t.topic.slice(0, 24),
          topic: t.topic,
          level: 1,
          theory: seg?.summary || t.cards[0]?.answer.slice(0, 180) || '',
          keyPoint: t.cards[0]?.misconception || '',
          timestampSec: t.cards[0]?.timestampSec ?? seg?.startSec ?? 0,
          keyTerms: lecture.keyTerms.slice(i, i + 3),
        };
      }),
    ];
  }, [lecture, topicStats]);

  const edges = useMemo(() => {
    const rawEdges = lecture.mindMap?.edges || [];
    if (rawEdges.length > 0) return rawEdges;
    return nodes.slice(1).map((n) => ({ from: nodes[0].id, to: n.id }));
  }, [lecture.mindMap?.edges, nodes]);

  const [selectedId, setSelectedId] = useState<string>(nodes[1]?.id || nodes[0]?.id || 'root');
  const selectedNode = nodes.find((n) => n.id === selectedId) || nodes[0];

  const hasRichContent = nodes.some((n) => Boolean(n.theory || n.formula || n.keyPoint));

  const handleEnrich = async () => {
    setEnriching(true);
    setEnrichError('');
    try {
      const res = await fetch('/api/lecture/mindmap/enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: lecture.title,
          summary: lecture.summary,
          keyTerms: lecture.keyTerms,
          segments: lecture.segments,
          topics: topicStats.map((t) => t.topic),
          language: lecture.language,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not enrich mind map.');
      if (data.mindMap && onMindMapUpdated) {
        await onMindMapUpdated(data.mindMap);
        if (data.mindMap.nodes?.[1]?.id) setSelectedId(data.mindMap.nodes[1].id);
      }
    } catch (err) {
      setEnrichError(err instanceof Error ? err.message : 'Enrichment failed.');
    } finally {
      setEnriching(false);
    }
  };

  // Compute clean layered SVG coordinates with curved Bezier branches
  const byLevel = new Map<number, MindMapNode[]>();
  for (const n of nodes) {
    const arr = byLevel.get(n.level) || [];
    arr.push(n);
    byLevel.set(n.level, arr);
  }
  const levels = Array.from(byLevel.keys()).sort((a, b) => a - b);
  const positions = new Map<string, { x: number; y: number }>();
  const width = 780;
  const height = Math.max(300, levels.length * 124 + 50);

  levels.forEach((lvl, li) => {
    const row = byLevel.get(lvl) || [];
    const y = 58 + li * 118;
    const step = width / (row.length + 1);
    row.forEach((node, ni) => {
      positions.set(node.id, { x: step * (ni + 1), y });
    });
  });

  const getStatus = (topic: string) => {
    const found = topicStats.find(
      (t) =>
        t.topic.toLowerCase() === topic.toLowerCase() ||
        (topic && t.topic.toLowerCase().includes(topic.toLowerCase())),
    );
    if (!found) {
      return { label: 'Concept', pct: null as number | null, fill: '#F8FAFC', stroke: '#94A3B8', text: '#0F172A' };
    }
    if (found.status === 'mastered') {
      return { label: 'Mastered', pct: found.masteryPct, fill: '#ECFDF5', stroke: '#047857', text: '#065F46' };
    }
    if (found.status === 'weak') {
      return { label: 'Weak Spot', pct: found.masteryPct, fill: '#FEF2F2', stroke: '#B91C1C', text: '#991B1B' };
    }
    return { label: 'Reviewing', pct: found.masteryPct, fill: '#FFFBEB', stroke: '#B45309', text: '#92400E' };
  };

  // Match related cards & chapter segment for the selected node
  const relatedCards = selectedNode
    ? cards.filter((c) => {
        const needle = (selectedNode.topic || selectedNode.label).toLowerCase();
        if (!needle || selectedNode.level === 0) return false;
        return (
          c.topic.toLowerCase().includes(needle) ||
          needle.includes(c.topic.toLowerCase()) ||
          c.question.toLowerCase().includes(needle)
        );
      })
    : [];

  const matchedSeg = selectedNode
    ? lecture.segments.find((s) => {
        const needle = (selectedNode.topic || selectedNode.label).toLowerCase();
        return (
          s.title.toLowerCase().includes(needle) ||
          (needle && needle.includes(s.title.toLowerCase())) ||
          (typeof selectedNode.timestampSec === 'number' &&
            selectedNode.timestampSec >= s.startSec &&
            selectedNode.timestampSec <= s.endSec)
        );
      })
    : undefined;

  const displayTheory =
    selectedNode?.theory ||
    matchedSeg?.summary ||
    (selectedNode?.level === 0 ? lecture.summary : relatedCards[0]?.answer) ||
    '';

  const displayKeyPoint = selectedNode?.keyPoint || relatedCards[0]?.misconception || '';
  const displayTs = selectedNode?.timestampSec ?? matchedSeg?.startSec ?? relatedCards[0]?.timestampSec ?? 0;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-[#E4E7EC] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-semibold text-[#101828]">Interactive mind map & key concepts</h3>
            <p className="text-xs text-[#667085] mt-0.5">
              Tap any node to explore its core theory, formulas, exam tips, and linked flashcards.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="hidden sm:flex items-center gap-2 text-xs text-[#475467]">
              <span className="text-[#047857] font-medium">Mastered</span>
              <span aria-hidden="true">·</span>
              <span className="text-[#B45309] font-medium">Reviewing</span>
              <span aria-hidden="true">·</span>
              <span className="text-[#B91C1C] font-medium">Weak</span>
            </div>
            {onMindMapUpdated && (
              <button
                type="button"
                disabled={enriching}
                onClick={() => void handleEnrich()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] disabled:opacity-50 whitespace-nowrap"
              >
                {enriching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                {enriching ? 'Enriching...' : hasRichContent ? 'Refresh theory & math' : 'Add theory & math'}
              </button>
            )}
          </div>
        </div>

        {enrichError && <p className="text-xs text-[#B91C1C]">{enrichError}</p>}

        <div className="w-full overflow-x-auto bg-[#F8FAFC] border border-[#E4E7EC] rounded-xl p-2">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full min-w-[580px] h-auto"
            role="img"
            aria-label="Lecture concept mind map"
          >
            {edges.map((e, idx) => {
              const p1 = positions.get(e.from);
              const p2 = positions.get(e.to);
              if (!p1 || !p2) return null;
              const y1 = p1.y + 26;
              const y2 = p2.y - 26;
              const midY = (y1 + y2) / 2;
              return (
                <path
                  key={idx}
                  d={`M ${p1.x} ${y1} C ${p1.x} ${midY}, ${p2.x} ${midY}, ${p2.x} ${y2}`}
                  fill="none"
                  stroke="#94A3B8"
                  strokeWidth="1.75"
                  strokeOpacity="0.65"
                />
              );
            })}
            {nodes.map((node) => {
              const pos = positions.get(node.id);
              if (!pos) return null;
              const st = getStatus(node.topic || node.label);
              const isSelected = selectedNode?.id === node.id;
              const isRoot = node.level === 0;
              return (
                <g
                  key={node.id}
                  transform={`translate(${pos.x}, ${pos.y})`}
                  onClick={() => setSelectedId(node.id)}
                  className="cursor-pointer"
                >
                  <rect
                    x={isRoot ? -92 : -76}
                    y={-28}
                    width={isRoot ? 184 : 152}
                    height={56}
                    rx={12}
                    fill={isRoot ? '#0F4C5C' : st.fill}
                    stroke={isSelected ? '#0F4C5C' : isRoot ? '#0B3A47' : st.stroke}
                    strokeWidth={isSelected ? 2.8 : 1.5}
                  />
                  <text
                    x={0}
                    y={-5}
                    textAnchor="middle"
                    fontSize={isRoot ? '13' : '12'}
                    fontWeight="600"
                    fill={isRoot ? '#FFFFFF' : st.text}
                  >
                    {node.label.slice(0, isRoot ? 22 : 18)}
                  </text>
                  <text
                    x={0}
                    y={13}
                    textAnchor="middle"
                    fontSize="10"
                    fill={isRoot ? '#BAE6ED' : '#475467'}
                  >
                    {isRoot
                      ? `${nodes.length - 1} key branches`
                      : `${st.label}${st.pct !== null ? ` · ${st.pct}%` : ''}${node.formula ? ' · fx' : ''}`}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Rich Detail Panel for the Selected Mind Map Node */}
        {selectedNode && (
          <div className="rounded-xl bg-[#F8FAFC] border border-[#CFE3E7] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#0F4C5C]">
                  {selectedNode.level === 0 ? 'Central Lecture Concept' : 'Branch Concept Details'}
                </p>
                <h4 className="font-display text-lg font-semibold text-[#101828] mt-0.5">
                  {selectedNode.label}
                  {selectedNode.topic && selectedNode.topic !== selectedNode.label ? (
                    <span className="text-sm font-normal text-[#667085]"> · {selectedNode.topic}</span>
                  ) : null}
                </h4>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onJumpToTimestamp && (
                  <button
                    type="button"
                    onClick={() => onJumpToTimestamp(displayTs)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono bg-white border border-[#E4E7EC] rounded-lg text-[#0F4C5C] hover:bg-[#EBF3F5]"
                  >
                    <Play className="w-3 h-3" />
                    {formatTimestamp(displayTs)}
                  </button>
                )}
                {onCreateVisual && (
                  <button
                    type="button"
                    onClick={() => onCreateVisual(selectedNode.topic || selectedNode.label)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-[#E4E7EC] rounded-lg text-[#101828] hover:bg-[#EBF3F5]"
                  >
                    <Sparkles className="w-3 h-3 text-[#D97706]" />
                    Visualize
                  </button>
                )}
                {selectedNode.topic && (
                  <button
                    type="button"
                    onClick={() => onSelectTopic(selectedNode.topic)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47]"
                  >
                    <BookOpen className="w-3 h-3" />
                    Drill cards
                  </button>
                )}
              </div>
            </div>

            {displayTheory && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#475467]">Core theory takeaway</p>
                <MathText text={displayTheory} className="text-sm text-[#1E293B] leading-relaxed" />
              </div>
            )}

            {selectedNode.formula && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#0F4C5C]">Key formula / equation</p>
                <MathFormulaBlock latex={selectedNode.formula} />
              </div>
            )}

            {displayKeyPoint && (
              <div className="flex items-start gap-2 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] px-3.5 py-2.5 text-xs text-[#92400E]">
                <Lightbulb className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
                <div>
                  <span className="font-semibold">Exam tip / watch out: </span>
                  <MathText text={displayKeyPoint} inline />
                </div>
              </div>
            )}

            {selectedNode.keyTerms && selectedNode.keyTerms.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-[#667085] mr-1">Key terms:</span>
                {selectedNode.keyTerms.map((term) => (
                  <span
                    key={term}
                    className="px-2 py-0.5 text-xs rounded-md bg-white border border-[#E4E7EC] text-[#334155]"
                  >
                    {term}
                  </span>
                ))}
              </div>
            )}

            {relatedCards.length > 0 && (
              <div className="pt-3 border-t border-[#DCE9EC] space-y-2">
                <p className="text-xs font-semibold text-[#475467]">
                  Related flashcards ({relatedCards.length})
                </p>
                <div className="grid sm:grid-cols-2 gap-2">
                  {relatedCards.slice(0, 4).map((c) => (
                    <div key={c.id} className="bg-white border border-[#E4E7EC] rounded-lg p-3 space-y-1 text-xs">
                      <MathText text={c.question} className="font-medium text-[#101828]" />
                      <MathText text={c.answer} className="text-[#475467] line-clamp-3" />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- Dual-Speaker Audio Revision Podcast ---------- */
export function PodcastView({ lecture, cards }: { lecture: Lecture; cards: Flashcard[] }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [script, setScript] = useState<Array<{ speaker: string; text: string }>>([]);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);

  const weakTopics = computeTopicStats(cards)
    .filter((t) => t.status === 'weak')
    .map((t) => t.topic);

  const generatePodcast = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/podcast/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: lecture.title,
          summary: lecture.summary,
          keyTerms: lecture.keyTerms,
          weakTopics,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not generate podcast.');
      setScript(data.script || []);
      if (data.audioBase64) {
        setAudioUrl(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Podcast generation failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white border border-[#E4E7EC] rounded-xl p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="font-display text-lg font-semibold text-[#101828]">Audio revision podcast</h3>
          <p className="text-sm text-[#475467] mt-1">
            Generate a dual-speaker spoken recap (Alex & Sam) emphasizing your weak topics using Gemini 3.8 Flash TTS.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={generatePodcast}
          className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] disabled:opacity-50 whitespace-nowrap"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Headphones className="w-4 h-4" />}
          {loading ? 'Synthesizing audio...' : audioUrl ? 'Regenerate recap' : 'Generate recap'}
        </button>
      </div>

      {error && <p className="text-xs text-[#B91C1C]">{error}</p>}

      {audioUrl && (
        <div className="bg-[#F7F8FA] border border-[#E4E7EC] rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs text-[#475467]">
            <span className="flex items-center gap-1.5 font-medium text-[#101828]">
              <Volume2 className="w-4 h-4 text-[#0F4C5C]" />
              Ready for commuting playback
            </span>
            <a
              href={audioUrl}
              download={`${lecture.title.replace(/[^a-z0-9]+/gi, '_')}_recap.wav`}
              className="flex items-center gap-1 text-[#0F4C5C] hover:underline"
            >
              <Download className="w-3.5 h-3.5" />
              Download WAV
            </a>
          </div>
          <audio controls src={audioUrl} className="w-full" />
        </div>
      )}

      {script.length > 0 && (
        <div className="divide-y divide-[#E4E7EC] border-t border-[#E4E7EC]">
          {script.map((line, i) => (
            <div key={i} className="py-3 text-sm flex gap-3">
              <span className="w-12 shrink-0 font-semibold text-[#0F4C5C]">{line.speaker}</span>
              <p className="text-[#475467] leading-relaxed">
                {line.text.replace(/<[^>]+>/g, '').replace(/\|[^|]+\|/g, '')}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
