import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Download,
  GitBranch,
  Image as ImageIcon,
  Lightbulb,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  ConceptExplainerNode,
  ConceptExplainerResult,
  LectureVisual,
  SupportedLang,
} from '../types';
import { MathFormulaBlock, MathText } from './MathText';
import { svgToDataUrl } from './VisualNotesView';

type ExplainerMode = 'guide' | 'image' | 'mindmap';
type DiagramStyle = 'auto' | 'flowchart' | 'math_plot' | 'concept_map' | 'comparison' | 'architecture';

interface ConceptExplainerProps {
  initialConcept?: string;
  initialMode?: ExplainerMode;
  lectureTitle?: string;
  contextText?: string;
  language?: SupportedLang;
  suggestedTopics?: string[];
  variant?: 'inline' | 'modal';
  onClose?: () => void;
  onSaveVisual?: (visual: LectureVisual) => void;
}

const ROLE_META: Record<
  ConceptExplainerNode['role'],
  { bg: string; border: string; text: string; badge: string }
> = {
  core: { bg: '#0F4C5C', border: '#0B3A47', text: '#FFFFFF', badge: 'Core idea' },
  meaning: { bg: '#EBF3F5', border: '#99C7D1', text: '#0F4C5C', badge: 'Plain meaning' },
  analogy: { bg: '#FFFBEB', border: '#FCD34D', text: '#92400E', badge: 'Analogy' },
  step: { bg: '#EFF6FF', border: '#93C5FD', text: '#1E3A8A', badge: 'How it works' },
  formula: { bg: '#ECFDF5', border: '#6EE7B7', text: '#065F46', badge: 'Formula / rule' },
  example: { bg: '#F5F3FF', border: '#C4B5FD', text: '#4C1D95', badge: 'Example' },
  mistake: { bg: '#FEF2F2', border: '#FCA5A5', text: '#991B1B', badge: 'Watch out' },
  term: { bg: '#F8FAFC', border: '#CBD5E1', text: '#334155', badge: 'Key detail' },
};

const DIAGRAM_STYLES: Array<{ id: DiagramStyle; label: string }> = [
  { id: 'auto', label: 'Auto best' },
  { id: 'flowchart', label: 'Step flowchart' },
  { id: 'math_plot', label: 'Math graph' },
  { id: 'concept_map', label: 'Concept web' },
  { id: 'comparison', label: 'Comparison' },
  { id: 'architecture', label: 'Block diagram' },
];

function MiniConceptMindMap({
  data,
  onVisualize,
}: {
  data: ConceptExplainerResult;
  onVisualize: () => void;
}) {
  const core = data.nodes.find((n) => n.role === 'core') || data.nodes[0];
  const branches = data.nodes.filter((n) => n.id !== core?.id);
  const [selectedId, setSelectedId] = useState<string>(branches[0]?.id || core?.id || '');

  useEffect(() => {
    setSelectedId(branches[0]?.id || core?.id || '');
  }, [data.concept]);

  const width = 760;
  const height = 390;
  const cx = width / 2;
  const cy = height / 2;
  const rx = 250;
  const ry = 132;

  const placed = useMemo(() => {
    const map = new Map<string, { x: number; y: number; node: ConceptExplainerNode }>();
    if (core) map.set(core.id, { x: cx, y: cy, node: core });
    branches.forEach((node, idx) => {
      const angle = (Math.PI * 2 * idx) / Math.max(1, branches.length) - Math.PI / 2;
      map.set(node.id, {
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
        node,
      });
    });
    return map;
  }, [core, branches]);

  const selected = data.nodes.find((n) => n.id === selectedId) || core;
  const selectedMeta = selected ? ROLE_META[selected.role] || ROLE_META.term : ROLE_META.term;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[#E4E7EC] bg-[#F8FAFC] overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full min-w-[600px] h-auto block">
          {/* Connectors */}
          {branches.map((b) => {
            const p1 = core ? placed.get(core.id) : null;
            const p2 = placed.get(b.id);
            if (!p1 || !p2) return null;
            const mx = (p1.x + p2.x) / 2;
            const my = (p1.y + p2.y) / 2;
            const isSel = selectedId === b.id;
            return (
              <path
                key={b.id}
                d={`M ${p1.x} ${p1.y} Q ${mx} ${p1.y + (my - p1.y) * 0.35} ${p2.x} ${p2.y}`}
                fill="none"
                stroke={isSel ? '#0F4C5C' : '#94A3B8'}
                strokeWidth={isSel ? 3 : 2}
                strokeDasharray={isSel ? undefined : '4 3'}
              />
            );
          })}

          {/* Branch nodes */}
          {branches.map((node) => {
            const pos = placed.get(node.id);
            if (!pos) return null;
            const meta = ROLE_META[node.role] || ROLE_META.term;
            const isSel = selectedId === node.id;
            const boxW = 158;
            const boxH = 54;
            return (
              <g
                key={node.id}
                transform={`translate(${pos.x - boxW / 2}, ${pos.y - boxH / 2})`}
                onClick={() => setSelectedId(node.id)}
                className="cursor-pointer"
              >
                <rect
                  width={boxW}
                  height={boxH}
                  rx={12}
                  fill={meta.bg}
                  stroke={isSel ? '#0F4C5C' : meta.border}
                  strokeWidth={isSel ? 2.8 : 1.5}
                />
                <text
                  x={boxW / 2}
                  y={19}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="600"
                  fill={meta.text}
                  opacity={0.78}
                >
                  {meta.badge.toUpperCase()}
                </text>
                <text
                  x={boxW / 2}
                  y={37}
                  textAnchor="middle"
                  fontSize="12.5"
                  fontWeight="700"
                  fill={meta.text}
                >
                  {node.label.length > 20 ? `${node.label.slice(0, 19)}…` : node.label}
                </text>
              </g>
            );
          })}

          {/* Central core node */}
          {core && placed.get(core.id) && (
            <g
              transform={`translate(${cx - 90}, ${cy - 34})`}
              onClick={() => setSelectedId(core.id)}
              className="cursor-pointer"
            >
              <rect
                width={180}
                height={68}
                rx={16}
                fill="#0F4C5C"
                stroke={selectedId === core.id ? '#F59E0B' : '#0B3A47'}
                strokeWidth={selectedId === core.id ? 3.5 : 2}
              />
              <text x={90} y={24} textAnchor="middle" fontSize="10" fontWeight="600" fill="#A5D4DE">
                CORE CONCEPT
              </text>
              <text x={90} y={44} textAnchor="middle" fontSize="13.5" fontWeight="700" fill="#FFFFFF">
                {core.label.length > 20 ? `${core.label.slice(0, 19)}…` : core.label}
              </text>
            </g>
          )}
        </svg>
      </div>

      {/* Selected branch easy-read card */}
      {selected && (
        <div
          className="rounded-xl border p-4 space-y-2.5"
          style={{ backgroundColor: selected.role === 'core' ? '#EBF3F5' : selectedMeta.bg, borderColor: selected.role === 'core' ? '#99C7D1' : selectedMeta.border }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[#475467]">
                {selectedMeta.badge}
              </span>
              <h4 className="font-display text-base font-semibold text-[#101828]">
                {selected.label}
              </h4>
            </div>
            <button
              type="button"
              onClick={onVisualize}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-[#D0D5DD] text-[#0F4C5C] rounded-lg hover:bg-[#F8FAFC]"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              Draw this as an image
            </button>
          </div>
          <MathText text={selected.detail} className="text-sm text-[#1E293B] leading-relaxed" />
          {selected.formula && <MathFormulaBlock latex={selected.formula} />}
        </div>
      )}
      <p className="text-[11px] text-[#667085]">
        Tap any branch on the mind map above to inspect its plain-English explanation, analogy, formula, or common mistake.
      </p>
    </div>
  );
}

export function ConceptExplainerPanel({
  initialConcept = '',
  initialMode = 'guide',
  lectureTitle = '',
  contextText = '',
  language = 'en',
  suggestedTopics = [],
  variant = 'inline',
  onClose,
  onSaveVisual,
}: ConceptExplainerProps) {
  const [concept, setConcept] = useState(initialConcept);
  const [mode, setMode] = useState<ExplainerMode>(initialMode);
  const [diagramStyle, setDiagramStyle] = useState<DiagramStyle>('auto');
  const [loadingExplain, setLoadingExplain] = useState(false);
  const [loadingImage, setLoadingImage] = useState(false);
  const [error, setError] = useState('');
  const [guide, setGuide] = useState<ConceptExplainerResult | null>(null);
  const [visual, setVisual] = useState<LectureVisual | null>(null);
  const [savedNotice, setSavedNotice] = useState('');

  const runExplain = async (targetConcept: string, alsoDraw = false) => {
    const clean = targetConcept.trim();
    if (!clean) {
      setError('Type or pick a concept to explain.');
      return;
    }
    setError('');
    setSavedNotice('');
    setConcept(clean);
    setLoadingExplain(true);
    try {
      const res = await fetch('/api/concept/explain-visual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          concept: clean,
          lectureTitle,
          context: contextText,
          language,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not explain concept.');
      setGuide(data as ConceptExplainerResult);
      if (alsoDraw) {
        const chosenStyle = (data.recommendedDiagramType || diagramStyle || 'auto') as DiagramStyle;
        setDiagramStyle(chosenStyle);
        void runImage(clean, chosenStyle);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate explanation.');
    } finally {
      setLoadingExplain(false);
    }
  };

  const runImage = async (targetConcept: string, styleOverride?: DiagramStyle) => {
    const clean = targetConcept.trim();
    if (!clean) {
      setError('Type or pick a concept first.');
      return;
    }
    setError('');
    setSavedNotice('');
    setLoadingImage(true);
    try {
      const res = await fetch('/api/lecture/visual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          concept: clean,
          lectureTitle,
          context: contextText,
          diagramType: styleOverride || diagramStyle,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not generate diagram.');
      const nextVisual: LectureVisual = {
        id: `vis_${Date.now().toString(36)}`,
        title: String(data.title || clean),
        caption: String(data.caption || ''),
        topic: clean,
        kind: 'svg',
        diagramType: data.diagramType || styleOverride || diagramStyle,
        svg: String(data.svg || ''),
        createdAt: Date.now(),
      };
      setVisual(nextVisual);
      if (onSaveVisual) {
        onSaveVisual(nextVisual);
        setSavedNotice('Saved diagram to this lecture’s Visuals & Downloads.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate diagram.');
    } finally {
      setLoadingImage(false);
    }
  };

  useEffect(() => {
    if (initialConcept.trim()) {
      setConcept(initialConcept);
      setMode(initialMode);
      void runExplain(initialConcept, initialMode === 'image');
    }
  }, [initialConcept, initialMode]);

  const downloadSvg = () => {
    if (!visual?.svg) return;
    const blob = new Blob([visual.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${visual.title.replace(/[^a-z0-9]+/gi, '_')}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const inner = (
    <div className={`bg-white border border-[#D8E7EA] rounded-2xl overflow-hidden flex flex-col ${variant === 'modal' ? 'max-h-[90vh] w-full max-w-4xl shadow-2xl' : ''}`}>
      {/* Header */}
      <div className="bg-[#0F3542] text-white px-5 py-4 flex items-start justify-between gap-4">
        <div className="space-y-0.5">
          <h3 className="font-display text-lg font-semibold flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#FBBF24]" />
            Explain simply with image or mind map
          </h3>
          <p className="text-xs text-[#CDEAF0]">
            {lectureTitle
              ? `Break down any concept from “${lectureTitle}” so anyone can understand it quickly.`
              : 'Type any topic to get a plain-English guide, visual diagram, and interactive concept mind map.'}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#CDEAF0] hover:text-white hover:bg-white/10"
            aria-label="Close explainer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Body */}
      <div className={`p-5 space-y-5 ${variant === 'modal' ? 'overflow-y-auto' : ''}`}>
        {/* Prompt bar + action buttons */}
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={concept}
              onChange={(e) => setConcept(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && concept.trim()) {
                  e.preventDefault();
                  void runExplain(concept, mode === 'image');
                }
              }}
              placeholder="Enter any concept (e.g., Chain Rule, Normalization, Ohm's Law)..."
              className="flex-1 px-3.5 py-2.5 text-sm border border-[#D0D5DD] rounded-lg focus:outline-none focus:border-[#0F4C5C]"
            />
            <button
              type="button"
              disabled={loadingExplain || loadingImage || !concept.trim()}
              onClick={() => {
                setMode('image');
                if (!guide || guide.concept.toLowerCase() !== concept.trim().toLowerCase()) {
                  void runExplain(concept, true);
                } else {
                  void runImage(concept);
                }
              }}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] disabled:opacity-50 whitespace-nowrap"
            >
              {loadingImage ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageIcon className="w-3.5 h-3.5" />}
              Explain by image
            </button>
            <button
              type="button"
              disabled={loadingExplain || !concept.trim()}
              onClick={() => {
                setMode('mindmap');
                void runExplain(concept, false);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-[#FFFBEB] text-[#92400E] border border-[#FCD34D] rounded-lg hover:bg-[#FEF3C7] disabled:opacity-50 whitespace-nowrap"
            >
              {loadingExplain ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitBranch className="w-3.5 h-3.5" />}
              Explain by mind map
            </button>
          </div>

          {suggestedTopics.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#667085] mr-1">Quick concepts:</span>
              {suggestedTopics.slice(0, 7).map((topic) => (
                <button
                  key={topic}
                  type="button"
                  onClick={() => {
                    setConcept(topic);
                    void runExplain(topic, mode === 'image');
                  }}
                  className="px-2.5 py-1 text-[11px] font-medium rounded-full bg-[#F2F4F7] text-[#344054] hover:bg-[#EBF3F5] hover:text-[#0F4C5C] transition-colors"
                >
                  {topic}
                </button>
              ))}
            </div>
          )}
        </div>

        {error && (
          <div className="rounded-lg bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs text-[#991B1B]">
            {error}
          </div>
        )}
        {savedNotice && (
          <div className="rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2 text-xs text-[#065F46]">
            {savedNotice}
          </div>
        )}

        {/* Mode Switcher */}
        {(guide || visual || loadingExplain || loadingImage) && (
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#F2F4F7] rounded-lg w-fit">
            {(
              [
                ['guide', 'Easy guide', BookOpen],
                ['image', 'Visual diagram', ImageIcon],
                ['mindmap', 'Concept mind map', GitBranch],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setMode(id);
                  if (id === 'image' && !visual && concept.trim() && !loadingImage) {
                    void runImage(concept, guide?.recommendedDiagramType || diagramStyle);
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  mode === id ? 'bg-white text-[#101828] shadow-xs' : 'text-[#475467] hover:text-[#101828]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Loading state */}
        {loadingExplain && mode !== 'image' && (
          <div className="py-10 flex items-center justify-center gap-2 text-sm text-[#475467]">
            <Loader2 className="w-4 h-4 animate-spin text-[#0F4C5C]" />
            Building a simple explanation and concept mind map...
          </div>
        )}

        {/* Easy Guide View */}
        {mode === 'guide' && guide && !loadingExplain && (
          <div className="space-y-4">
            <div className="rounded-xl bg-[#EBF3F5] border border-[#BBD8DF] p-4 space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#0F4C5C]">
                Big takeaway
              </p>
              <h4 className="font-display text-lg font-semibold text-[#101828]">{guide.headline}</h4>
              <MathText text={guide.simpleExplanation} className="text-sm text-[#1E293B] leading-relaxed" />
            </div>

            {guide.formula && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#065F46]">Key formula</p>
                <MathFormulaBlock latex={guide.formula} />
              </div>
            )}

            <div className="grid md:grid-cols-2 gap-4">
              {guide.analogy && (
                <div className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] p-4 space-y-1.5">
                  <h5 className="text-xs font-semibold text-[#92400E] flex items-center gap-1.5">
                    <Lightbulb className="w-3.5 h-3.5" />
                    Think of it like this (Analogy)
                  </h5>
                  <MathText text={guide.analogy} className="text-sm text-[#451A03] leading-relaxed" />
                </div>
              )}

              {guide.example && (
                <div className="rounded-xl bg-[#F5F3FF] border border-[#DDD6FE] p-4 space-y-1.5">
                  <h5 className="text-xs font-semibold text-[#5B21B6]">Quick example</h5>
                  <MathText text={guide.example} className="text-sm text-[#2E1065] leading-relaxed" />
                </div>
              )}
            </div>

            {guide.steps.length > 0 && (
              <div className="rounded-xl border border-[#E4E7EC] p-4 space-y-2">
                <h5 className="text-xs font-semibold text-[#101828]">Step-by-step understanding</h5>
                <ol className="space-y-1.5">
                  {guide.steps.map((s, idx) => (
                    <li key={idx} className="flex items-start gap-2.5 text-sm text-[#344054]">
                      <span className="w-5 h-5 rounded-full bg-[#0F4C5C] text-white text-[11px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                        {idx + 1}
                      </span>
                      <MathText text={s} className="leading-relaxed" />
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {guide.commonMistake && (
              <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] p-4 space-y-1">
                <h5 className="text-xs font-semibold text-[#991B1B] flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Common mistake to avoid
                </h5>
                <MathText text={guide.commonMistake} className="text-sm text-[#7F1D1D] leading-relaxed" />
              </div>
            )}
          </div>
        )}

        {/* Visual Diagram View */}
        {mode === 'image' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {DIAGRAM_STYLES.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    disabled={loadingImage}
                    onClick={() => {
                      setDiagramStyle(st.id);
                      void runImage(concept, st.id);
                    }}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-lg border transition-colors ${
                      diagramStyle === st.id
                        ? 'bg-[#0F4C5C] text-white border-[#0F4C5C]'
                        : 'bg-white text-[#475467] border-[#D0D5DD] hover:border-[#0F4C5C]'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
              {visual?.svg && (
                <button
                  type="button"
                  onClick={downloadSvg}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium border border-[#D0D5DD] rounded-lg hover:bg-[#F8FAFC] text-[#101828]"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download diagram
                </button>
              )}
            </div>

            {loadingImage ? (
              <div className="h-64 rounded-xl border border-dashed border-[#99C7D1] bg-[#F8FAFC] flex flex-col items-center justify-center gap-2 text-sm text-[#475467]">
                <Loader2 className="w-5 h-5 animate-spin text-[#0F4C5C]" />
                Drawing a labeled diagram to explain “{concept}”...
              </div>
            ) : visual?.svg ? (
              <div className="rounded-xl border border-[#E4E7EC] bg-[#F8FAFC] overflow-hidden">
                <img
                  src={svgToDataUrl(visual.svg)}
                  alt={visual.title}
                  className="w-full h-auto block bg-white"
                />
                <div className="p-3.5 border-t border-[#E4E7EC] bg-white space-y-1">
                  <p className="text-sm font-semibold text-[#101828]">{visual.title}</p>
                  {visual.caption && (
                    <MathText text={visual.caption} className="text-xs text-[#475467]" />
                  )}
                </div>
              </div>
            ) : (
              <div className="h-44 rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] flex items-center justify-center text-sm text-[#667085]">
                Click “Explain by image” or pick a diagram style above to draw this concept.
              </div>
            )}

            {guide && (
              <div className="rounded-xl bg-[#EBF3F5] border border-[#BBD8DF] p-3.5 text-xs text-[#0F4C5C] leading-relaxed">
                <span className="font-semibold">Simple summary: </span>
                <MathText text={guide.simpleExplanation} className="inline" />
              </div>
            )}
          </div>
        )}

        {/* Interactive Concept Mind Map View */}
        {mode === 'mindmap' && guide && !loadingExplain && (
          <MiniConceptMindMap
            data={guide}
            onVisualize={() => {
              setMode('image');
              if (!visual) void runImage(concept, guide.recommendedDiagramType || 'auto');
            }}
          />
        )}

        {/* Empty welcome prompt */}
        {!guide && !visual && !loadingExplain && !loadingImage && (
          <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-8 text-center space-y-2">
            <Sparkles className="w-6 h-6 mx-auto text-[#0F4C5C]" />
            <p className="text-sm font-medium text-[#101828]">
              Understand any hard topic in seconds
            </p>
            <p className="text-xs text-[#667085] max-w-md mx-auto">
              Choose a quick concept chip above or type your own question, then tap <strong>Explain by image</strong> or <strong>Explain by mind map</strong>.
            </p>
          </div>
        )}
      </div>
    </div>
  );

  if (variant === 'modal') {
    return (
      <div
        className="fixed inset-0 z-50 bg-[#0B2430]/75 flex items-center justify-center p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget && onClose) onClose();
        }}
      >
        {inner}
      </div>
    );
  }
  return inner;
}
