import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Download,
  FileDown,
  FileText,
  FolderDown,
  GitBranch,
  Image as ImageIcon,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  DownloadedPackRecord,
  DownloadFormatTag,
  Flashcard,
  Lecture,
  LectureVisual,
  Subject,
} from '../types';
import {
  downloadCheatSheetPDF,
  downloadFullStudyPackPDF,
  downloadPrintableStudyPackHTML,
  exportFullStudyPackMarkdown,
} from '../lib/pdfExport';
import { exportCardsToAnkiTSV } from '../lib/sm2';
import {
  loadDownloadedPacks,
  loadLectureVisuals,
  recordDownloadedPack,
  removeDownloadedPack,
  saveLectureVisuals,
} from '../lib/store';
import { extractLatexFormulas, MathFormulaBlock, MathText } from './MathText';
import { svgToDataUrl } from './VisualNotesView';
import { ConceptExplainerPanel } from './ConceptExplainerModal';

type ReaderTab = 'theory' | 'cards' | 'mindmap' | 'visuals' | 'explain';

function formatRelativeDate(ts: number): string {
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function DownloadsHubView({
  subjects,
  lectures,
  cardsByLecture,
  onOpenLecture,
  onNotify,
}: {
  subjects: Subject[];
  lectures: Lecture[];
  cardsByLecture: Record<string, Flashcard[]>;
  onOpenLecture: (lectureId: string, tab?: 'cards' | 'map' | 'visuals') => void;
  onNotify: (msg: string) => void;
}) {
  const [packs, setPacks] = useState<DownloadedPackRecord[]>(() => loadDownloadedPacks());
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [readerTab, setReaderTab] = useState<ReaderTab>('theory');
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [explainState, setExplainState] = useState<{
    open: boolean;
    concept: string;
    mode: 'guide' | 'image' | 'mindmap';
    lecture?: Lecture;
    context?: string;
    topics?: string[];
  }>({ open: false, concept: '', mode: 'guide' });

  const refreshPacks = () => setPacks(loadDownloadedPacks());

  const subjectMap = useMemo(
    () => Object.fromEntries(subjects.map((s) => [s.id, s.name])),
    [subjects],
  );

  const selectedPack = packs.find((p) => p.lectureId === selectedId) || null;

  const filteredPacks = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return packs;
    return packs.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.subjectName.toLowerCase().includes(q) ||
        p.lecture.keyTerms.some((t) => t.toLowerCase().includes(q)),
    );
  }, [packs, search]);

  const unsavedLectures = useMemo(() => {
    const savedIds = new Set(packs.map((p) => p.lectureId));
    return lectures.filter((l) => !savedIds.has(l.id));
  }, [lectures, packs]);

  const downloadBlob = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const triggerDownload = async (
    pack: { lecture: Lecture; subjectName: string; cards: Flashcard[]; visuals: LectureVisual[] },
    format: DownloadFormatTag,
  ) => {
    setMenuOpenId(null);
    const safeName = pack.lecture.title.replace(/[^a-z0-9]+/gi, '_');
    if (format === 'PDF') {
      await downloadFullStudyPackPDF(pack.lecture, pack.cards, pack.visuals);
      onNotify('Downloaded Full Study Pack PDF.');
    } else if (format === 'HTML') {
      downloadPrintableStudyPackHTML(pack.lecture, pack.cards, pack.visuals);
      onNotify('Downloaded Math & Diagrams Pack (.html).');
    } else if (format === 'MD') {
      downloadBlob(
        exportFullStudyPackMarkdown(pack.lecture, pack.cards),
        `${safeName}_full_notes.md`,
        'text/markdown',
      );
      onNotify('Downloaded Full Notes & LaTeX (.md).');
    } else if (format === 'Cards PDF') {
      downloadCheatSheetPDF(pack.lecture, pack.cards);
      onNotify('Downloaded Flashcards Only PDF.');
    } else if (format === 'Anki') {
      downloadBlob(
        exportCardsToAnkiTSV(pack.cards, pack.lecture.title),
        `${safeName}_anki.tsv`,
        'text/tab-separated-values',
      );
      onNotify('Downloaded Anki deck (.tsv).');
    } else {
      onNotify('Saved lecture study pack to Downloads Hub.');
    }
    const next = recordDownloadedPack(pack.lecture, pack.subjectName, pack.cards, pack.visuals, format);
    setPacks(next);
  };

  const handleSaveCloudLecture = (lec: Lecture, openReader = false) => {
    const lecCards = cardsByLecture[lec.id] || [];
    const lecVisuals = loadLectureVisuals<LectureVisual>(lec.id);
    const next = recordDownloadedPack(
      lec,
      subjectMap[lec.subjectId] || 'Subject',
      lecCards,
      lecVisuals,
      'Offline',
    );
    setPacks(next);
    if (openReader) {
      setSelectedId(lec.id);
      setReaderTab('theory');
    }
    onNotify(`Saved “${lec.title}” to Downloads Hub.`);
  };

  const handleSaveExplainerVisual = (lectureId: string | undefined, visual: LectureVisual) => {
    if (!lectureId) return;
    const currentVisuals = loadLectureVisuals<LectureVisual>(lectureId);
    const nextVisuals = [visual, ...currentVisuals.filter((v) => v.id !== visual.id)].slice(0, 20);
    saveLectureVisuals(lectureId, nextVisuals);

    const existingPack = packs.find((p) => p.lectureId === lectureId);
    if (existingPack) {
      const updated = recordDownloadedPack(
        existingPack.lecture,
        existingPack.subjectName,
        existingPack.cards,
        nextVisuals,
        existingPack.formats[0] || 'Offline',
      );
      setPacks(updated);
    }
  };

  const openQuickExplainer = (
    concept: string,
    mode: 'guide' | 'image' | 'mindmap',
    pack?: DownloadedPackRecord,
  ) => {
    const topics = pack
      ? Array.from(
          new Set([
            ...pack.cards.map((c) => c.topic),
            ...pack.lecture.segments.map((s) => s.title),
            ...pack.lecture.keyTerms,
          ]),
        )
          .filter(Boolean)
          .slice(0, 8)
      : packs
          .flatMap((p) => p.lecture.keyTerms)
          .filter(Boolean)
          .slice(0, 8);

    setExplainState({
      open: true,
      concept,
      mode,
      lecture: pack?.lecture,
      context: pack
        ? `${pack.lecture.summary}\n${pack.lecture.segments
            .slice(0, 3)
            .map((s) => `${s.title}: ${s.summary}`)
            .join('\n')}`
        : '',
      topics,
    });
  };

  // Dedicated Offline Reader view for a selected downloaded pack
  if (selectedPack) {
    const formulas = Array.from(
      new Set([
        ...(selectedPack.lecture.mindMap?.nodes || [])
          .map((n) => (n.formula || '').trim())
          .filter(Boolean),
        ...extractLatexFormulas([
          selectedPack.lecture.summary,
          ...selectedPack.lecture.segments.map((s) => `${s.summary} ${s.text}`),
          ...selectedPack.cards.map((c) => `${c.question} ${c.answer}`),
        ]),
      ]),
    ).slice(0, 14);

    const topicChips = Array.from(
      new Set([
        ...selectedPack.cards.map((c) => c.topic),
        ...selectedPack.lecture.segments.map((s) => s.title),
        ...selectedPack.lecture.keyTerms,
      ]),
    )
      .filter(Boolean)
      .slice(0, 10);

    const liveVisuals = loadLectureVisuals<LectureVisual>(selectedPack.lectureId);
    const readerVisuals = liveVisuals.length >= selectedPack.visuals.length ? liveVisuals : selectedPack.visuals;

    return (
      <div className="space-y-6">
        <div className="rounded-2xl bg-[#0F3542]/92 border border-[#2B6676] px-6 py-5 text-white space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 max-w-3xl">
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#CDEAF0] hover:text-white"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Downloads Hub
              </button>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white">
                {selectedPack.title}
              </h1>
              <p className="text-xs text-[#CDEAF0] tabular-nums">
                {selectedPack.subjectName} · {selectedPack.cards.length} flashcards ·{' '}
                {selectedPack.lecture.segments.length} theory chapters · {readerVisuals.length} visuals · Saved{' '}
                {formatRelativeDate(selectedPack.lastDownloadedAt)}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openQuickExplainer(selectedPack.title, 'image', selectedPack)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#F59E0B] text-[#0B2430] rounded-lg hover:bg-[#FBBF24]"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                Explain by image
              </button>
              <button
                type="button"
                onClick={() => setReaderTab('explain')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white text-[#0F4C5C] rounded-lg hover:bg-[#EBF3F5]"
              >
                <GitBranch className="w-3.5 h-3.5" />
                Explain by mind map
              </button>
              <button
                type="button"
                onClick={() => void triggerDownload(selectedPack, 'PDF')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[#2B6676] text-white rounded-lg hover:bg-white/10"
              >
                <FileDown className="w-3.5 h-3.5" />
                PDF Pack
              </button>
              <button
                type="button"
                onClick={() => void triggerDownload(selectedPack, 'HTML')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[#2B6676] text-white rounded-lg hover:bg-white/10"
              >
                <FileText className="w-3.5 h-3.5" />
                Math HTML
              </button>
            </div>
          </div>

          {/* Reader Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {(
              [
                ['theory', 'Theory & Math'],
                ['cards', `Flashcards (${selectedPack.cards.length})`],
                ['mindmap', 'Mind Map'],
                ['visuals', `Visuals (${readerVisuals.length})`],
                ['explain', 'Explain Simply'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setReaderTab(id)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  readerTab === id
                    ? 'bg-white text-[#0F3542]'
                    : 'bg-white/10 text-[#CDEAF0] hover:bg-white/20'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Tab: Theory & Math */}
        {readerTab === 'theory' && (
          <div className="grid lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-8 space-y-4">
              <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl p-6 space-y-3">
                <h2 className="font-display text-lg font-semibold text-[#101828]">Executive summary</h2>
                <MathText text={selectedPack.lecture.summary} className="text-sm text-[#344054] leading-relaxed" />
                {selectedPack.lecture.keyTerms.length > 0 && (
                  <div className="pt-2 border-t border-[#E4E7EC] flex flex-wrap gap-1.5">
                    {selectedPack.lecture.keyTerms.map((term) => (
                      <button
                        key={term}
                        type="button"
                        onClick={() => openQuickExplainer(term, 'mindmap', selectedPack)}
                        className="px-2.5 py-1 text-xs font-medium rounded-full bg-[#EBF3F5] text-[#0F4C5C] hover:bg-[#D5E9EE]"
                      >
                        {term}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl divide-y divide-[#E4E7EC]">
                {selectedPack.lecture.segments.map((seg) => (
                  <div key={seg.index} className="p-6 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-base font-semibold text-[#101828]">{seg.title}</h3>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openQuickExplainer(seg.title, 'image', selectedPack)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#EBF3F5] text-[#0F4C5C] rounded-lg hover:bg-[#D5E9EE]"
                        >
                          <ImageIcon className="w-3 h-3" />
                          Visual
                        </button>
                        <button
                          type="button"
                          onClick={() => openQuickExplainer(seg.title, 'mindmap', selectedPack)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] rounded-lg hover:bg-[#FEF3C7]"
                        >
                          <GitBranch className="w-3 h-3" />
                          Mind map
                        </button>
                      </div>
                    </div>
                    {seg.summary && (
                      <MathText text={seg.summary} className="text-xs italic text-[#667085]" />
                    )}
                    <MathText text={seg.text} className="text-sm text-[#344054] leading-relaxed" />
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-4 space-y-4">
              <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl p-5 space-y-3">
                <h3 className="font-display text-base font-semibold text-[#101828]">Key formulas & math</h3>
                {formulas.length === 0 ? (
                  <p className="text-xs text-[#667085]">
                    No equations detected in this pack yet. Click “Explain simply” to break down any formula visually.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {formulas.map((f, idx) => (
                      <div key={idx} className="space-y-1">
                        <MathFormulaBlock latex={f} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl p-5 space-y-2.5">
                <h3 className="font-display text-base font-semibold text-[#101828]">Re-download formats</h3>
                <div className="grid grid-cols-1 gap-2">
                  {(
                    [
                      ['PDF', 'Full Study Pack (PDF)'],
                      ['HTML', 'Exact Math & Diagrams (.html)'],
                      ['MD', 'Notes & LaTeX (.md)'],
                      ['Cards PDF', 'Flashcards Only (PDF)'],
                      ['Anki', 'Anki Deck (.tsv)'],
                    ] as const
                  ).map(([fmt, label]) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => void triggerDownload(selectedPack, fmt)}
                      className="w-full text-left px-3 py-2 text-xs font-medium rounded-lg border border-[#E4E7EC] hover:bg-[#EBF3F5] hover:text-[#0F4C5C] flex items-center justify-between"
                    >
                      <span>{label}</span>
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  ))}
                </div>
                {lectures.some((l) => l.id === selectedPack.lectureId) && (
                  <button
                    type="button"
                    onClick={() => onOpenLecture(selectedPack.lectureId, 'cards')}
                    className="w-full mt-1 px-3 py-2 text-xs font-semibold bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47]"
                  >
                    Open full interactive workspace
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Tab: Flashcards */}
        {readerTab === 'cards' && (
          <div className="grid md:grid-cols-2 gap-4">
            {selectedPack.cards.map((card, idx) => (
              <div
                key={card.id || idx}
                className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl p-5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#0F4C5C]">
                    #{idx + 1} · {card.topic}
                  </p>
                  <MathText text={card.question} className="font-display text-base font-semibold text-[#101828]" />
                  <div className="pt-2 border-t border-[#E4E7EC]">
                    <MathText text={card.answer} className="text-sm text-[#344054] leading-relaxed" />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openQuickExplainer(card.topic || card.question, 'image', selectedPack)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#EBF3F5] text-[#0F4C5C] rounded-lg hover:bg-[#D5E9EE]"
                  >
                    <ImageIcon className="w-3 h-3" />
                    Explain by image
                  </button>
                  <button
                    type="button"
                    onClick={() => openQuickExplainer(card.topic || card.question, 'mindmap', selectedPack)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] rounded-lg hover:bg-[#FEF3C7]"
                  >
                    <GitBranch className="w-3 h-3" />
                    Mind map
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Tab: Mind Map */}
        {readerTab === 'mindmap' && (
          <div className="space-y-4">
            {selectedPack.lecture.mindMap?.nodes?.length ? (
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                {selectedPack.lecture.mindMap.nodes.map((node) => (
                  <div
                    key={node.id}
                    className={`rounded-2xl border p-5 space-y-2.5 ${
                      node.level === 0
                        ? 'bg-[#0F3542] border-[#2B6676] text-white'
                        : 'bg-[rgba(255,255,255,0.96)] border-[#D8E7EA] text-[#101828]'
                    }`}
                  >
                    <p className={`text-[11px] font-semibold uppercase tracking-wide ${node.level === 0 ? 'text-[#7DD3D8]' : 'text-[#0F4C5C]'}`}>
                      {node.level === 0 ? 'Core Concept' : 'Branch Concept'}
                    </p>
                    <h3 className="font-display text-lg font-semibold">{node.label}</h3>
                    {node.theory && (
                      <MathText
                        text={node.theory}
                        className={`text-sm leading-relaxed ${node.level === 0 ? 'text-[#E0F2F5]' : 'text-[#344054]'}`}
                      />
                    )}
                    {node.formula && (
                      <div className={node.level === 0 ? 'rounded-lg bg-white text-[#101828] p-2' : ''}>
                        <MathFormulaBlock latex={node.formula} />
                      </div>
                    )}
                    {node.keyPoint && (
                      <p className={`text-xs ${node.level === 0 ? 'text-[#FDE68A]' : 'text-[#92400E]'}`}>
                        Exam tip: {node.keyPoint}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => openQuickExplainer(node.label, 'image', selectedPack)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg ${
                          node.level === 0
                            ? 'bg-[#F59E0B] text-[#0B2430]'
                            : 'bg-[#EBF3F5] text-[#0F4C5C]'
                        }`}
                      >
                        <ImageIcon className="w-3 h-3" />
                        Draw visual
                      </button>
                      <button
                        type="button"
                        onClick={() => openQuickExplainer(node.label, 'mindmap', selectedPack)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg ${
                          node.level === 0
                            ? 'bg-white/15 text-white'
                            : 'bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]'
                        }`}
                      >
                        <Sparkles className="w-3 h-3" />
                        Explain simply
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl p-8 text-center space-y-3">
                <p className="text-sm text-[#475467]">
                  This pack doesn’t have a saved mind map yet — generate an easy concept mind map instantly below.
                </p>
                <button
                  type="button"
                  onClick={() => setReaderTab('explain')}
                  className="px-4 py-2 text-xs font-semibold bg-[#0F4C5C] text-white rounded-lg"
                >
                  Open Explain Simply
                </button>
              </div>
            )}
          </div>
        )}

        {/* Tab: Visuals */}
        {readerTab === 'visuals' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-4">
              <p className="text-sm text-[#344054]">
                Generate new labeled study diagrams straight from this downloaded pack.
              </p>
              <button
                type="button"
                onClick={() => openQuickExplainer(topicChips[0] || selectedPack.title, 'image', selectedPack)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47]"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                Generate new diagram
              </button>
            </div>
            {readerVisuals.length === 0 ? (
              <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl p-10 text-center text-sm text-[#667085]">
                No visual diagrams saved for this lecture yet. Click “Generate new diagram” to draw one right now.
              </div>
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                {readerVisuals.map((v) => {
                  const src = v.kind === 'svg' && v.svg ? svgToDataUrl(v.svg) : v.imageUrl || '';
                  return (
                    <div key={v.id} className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl overflow-hidden">
                      {src && <img src={src} alt={v.title} className="w-full h-auto bg-white block" />}
                      <div className="p-4 space-y-1">
                        <p className="text-sm font-semibold text-[#101828]">{v.title}</p>
                        {v.caption && <MathText text={v.caption} className="text-xs text-[#475467]" />}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Tab: Explain Simply (embedded) */}
        {readerTab === 'explain' && (
          <ConceptExplainerPanel
            variant="inline"
            initialConcept={topicChips[0] || selectedPack.title}
            initialMode="mindmap"
            lectureTitle={selectedPack.title}
            contextText={`${selectedPack.lecture.summary}\n${selectedPack.lecture.segments.slice(0, 3).map((s) => s.summary).join('\n')}`}
            language={selectedPack.lecture.language}
            suggestedTopics={topicChips}
            onSaveVisual={(vis) => handleSaveExplainerVisual(selectedPack.lectureId, vis)}
          />
        )}

        {explainState.open && (
          <ConceptExplainerPanel
            variant="modal"
            initialConcept={explainState.concept}
            initialMode={explainState.mode}
            lectureTitle={explainState.lecture?.title}
            contextText={explainState.context}
            language={explainState.lecture?.language || 'en'}
            suggestedTopics={explainState.topics}
            onClose={() => setExplainState((s) => ({ ...s, open: false }))}
            onSaveVisual={(vis) => handleSaveExplainerVisual(explainState.lecture?.id, vis)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header banner */}
      <div className="rounded-2xl bg-[#0F3542]/92 border border-[#2B6676] px-6 py-5 text-white flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <h1 className="font-display text-3xl font-semibold text-white">Downloads & Study Packs</h1>
          <p className="text-sm text-[#CDEAF0]">
            All your downloaded PDFs, HTML math packs, theory notes, flashcards, and diagrams in one place—with instant image and mind-map explanations.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openQuickExplainer('', 'image')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#F59E0B] text-[#0B2430] rounded-lg hover:bg-[#FBBF24]"
          >
            <ImageIcon className="w-4 h-4" />
            Explain by image
          </button>
          <button
            type="button"
            onClick={() => openQuickExplainer('', 'mindmap')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-white text-[#0F4C5C] rounded-lg hover:bg-[#EBF3F5]"
          >
            <GitBranch className="w-4 h-4" />
            Explain by mind map
          </button>
        </div>
      </div>

      {/* Inline quick Concept Explainer studio */}
      <ConceptExplainerPanel
        variant="inline"
        initialMode="guide"
        suggestedTopics={Array.from(
          new Set([
            ...packs.flatMap((p) => p.lecture.keyTerms),
            ...lectures.flatMap((l) => l.keyTerms),
          ]),
        )
          .filter(Boolean)
          .slice(0, 8)}
        onSaveVisual={
          packs[0] ? (vis) => handleSaveExplainerVisual(packs[0].lectureId, vis) : undefined
        }
      />

      {/* Search saved packs */}
      {packs.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="inline-block font-display text-lg font-semibold text-white bg-[#0D2B35]/85 border border-[#2B6676] px-3.5 py-1.5 rounded-lg">
            Your downloaded packs ({packs.length})
          </h2>
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-[#667085] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search downloaded lectures or topics..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-[#D8E7EA] rounded-lg focus:outline-none focus:border-[#0F4C5C]"
            />
          </div>
        </div>
      )}

      {/* Downloaded packs grid */}
      {filteredPacks.length > 0 ? (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredPacks.map((pack) => (
            <div
              key={pack.lectureId}
              className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#0F4C5C]">
                    {pack.subjectName}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      removeDownloadedPack(pack.lectureId);
                      refreshPacks();
                      onNotify(`Removed “${pack.title}” from Downloads Hub.`);
                    }}
                    className="p-1 text-[#98A2B3] hover:text-[#B91C1C]"
                    aria-label="Remove download"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <h3 className="font-display text-lg font-semibold text-[#101828] leading-snug">
                  {pack.title}
                </h3>

                <p className="text-xs text-[#667085] tabular-nums">
                  {pack.cardCount} cards · {pack.segmentCount} chapters · {pack.visualCount} visuals
                  {pack.hasMath ? ' · Math / LaTeX' : ''}
                </p>

                <div className="flex flex-wrap gap-1.5">
                  {pack.formats.map((fmt) => (
                    <span
                      key={fmt}
                      className="px-2 py-0.5 text-[10px] font-semibold rounded bg-[#EBF3F5] text-[#0F4C5C]"
                    >
                      {fmt}
                    </span>
                  ))}
                  <span className="text-[11px] text-[#667085] self-center ml-1">
                    {formatRelativeDate(pack.lastDownloadedAt)}
                  </span>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-[#E4E7EC]">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(pack.lectureId);
                      setReaderTab('theory');
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47]"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    Open pack
                  </button>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() =>
                        setMenuOpenId(menuOpenId === pack.lectureId ? null : pack.lectureId)
                      }
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium border border-[#D0D5DD] bg-white rounded-lg hover:bg-[#F8FAFC]"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    {menuOpenId === pack.lectureId && (
                      <div className="absolute right-0 bottom-full mb-1.5 w-52 bg-white border border-[#E4E7EC] rounded-xl shadow-lg p-1 z-30">
                        {(
                          [
                            ['PDF', 'Full Study Pack PDF'],
                            ['HTML', 'Math & Diagrams (.html)'],
                            ['MD', 'Notes & LaTeX (.md)'],
                            ['Cards PDF', 'Flashcards only PDF'],
                            ['Anki', 'Anki deck (.tsv)'],
                          ] as const
                        ).map(([fmt, label]) => (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() => void triggerDownload(pack, fmt)}
                            className="w-full text-left px-3 py-1.5 text-xs text-[#344054] rounded-lg hover:bg-[#EBF3F5] hover:text-[#0F4C5C]"
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => openQuickExplainer(pack.title, 'image', pack)}
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#EBF3F5] text-[#0F4C5C] rounded-lg hover:bg-[#D5E9EE]"
                  >
                    <ImageIcon className="w-3 h-3" />
                    Explain by image
                  </button>
                  <button
                    type="button"
                    onClick={() => openQuickExplainer(pack.title, 'mindmap', pack)}
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] rounded-lg hover:bg-[#FEF3C7]"
                  >
                    <GitBranch className="w-3 h-3" />
                    Mind map
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl p-8 text-center space-y-2">
          <FolderDown className="w-8 h-8 mx-auto text-[#0F4C5C]" />
          <h3 className="font-display text-lg font-semibold text-[#101828]">
            {search ? 'No matching downloaded packs' : 'Your Downloads Hub is ready'}
          </h3>
          <p className="text-sm text-[#475467] max-w-lg mx-auto">
            {search
              ? 'Try another search keyword.'
              : 'Any time you download a Study Pack (PDF, Math HTML, Markdown, or Anki) or click “Save offline” inside a lecture, it automatically appears here for easy reading and visual explanations.'}
          </p>
        </div>
      )}

      {/* Save existing lectures straight into Downloads Hub */}
      {unsavedLectures.length > 0 && (
        <section className="space-y-3">
          <h2 className="inline-block font-display text-lg font-semibold text-white bg-[#0D2B35]/85 border border-[#2B6676] px-3.5 py-1.5 rounded-lg">
            Save lectures for offline reading
          </h2>
          <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl divide-y divide-[#E4E7EC]">
            {unsavedLectures.map((lec) => {
              const cnt = (cardsByLecture[lec.id] || []).length;
              return (
                <div key={lec.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#101828] truncate">{lec.title}</p>
                    <p className="text-xs text-[#667085] tabular-nums">
                      {subjectMap[lec.subjectId] || 'Subject'} · {cnt} cards · {lec.segments.length} chapters
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSaveCloudLecture(lec, true)}
                      className="px-3.5 py-1.5 text-xs font-semibold bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47]"
                    >
                      Save & open
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {explainState.open && (
        <ConceptExplainerPanel
          variant="modal"
          initialConcept={explainState.concept}
          initialMode={explainState.mode}
          lectureTitle={explainState.lecture?.title}
          contextText={explainState.context}
          language={explainState.lecture?.language || 'en'}
          suggestedTopics={explainState.topics}
          onClose={() => setExplainState((s) => ({ ...s, open: false }))}
          onSaveVisual={(vis) => handleSaveExplainerVisual(explainState.lecture?.id, vis)}
        />
      )}
    </div>
  );
}
