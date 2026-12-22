import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  Download,
  ExternalLink,
  FileDown,
  FileText,
  FolderDown,
  GitBranch,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Play,
  Share2,
  Sparkles,
} from 'lucide-react';
import type { DownloadFormatTag, Flashcard, Lecture, LectureVisual, StudyResource, SupportedLang } from '../types';
import {
  exportCardsToAnkiTSV,
  formatTimestamp,
  type ReviewQuality,
} from '../lib/sm2';
import {
  isDeckSavedOffline,
  loadLectureVisuals,
  recordDownloadedPack,
  removeDeckOffline,
  removeDownloadedPack,
  saveDeckOffline,
  saveLectureVisuals,
} from '../lib/store';
import {
  downloadCheatSheetPDF,
  downloadFullStudyPackPDF,
  downloadPrintableStudyPackHTML,
  exportFullStudyPackMarkdown,
} from '../lib/pdfExport';
import { FlashcardStage } from './FlashcardStage';
import { LectureChat } from './LectureChat';
import { ConfusionPanel, KnowledgeGapMap, PodcastView, TeachBackView } from './InteractiveTools';
import { PracticeTestView, ResourcesView } from './PracticeAndResources';
import { VisualNotesView } from './VisualNotesView';
import { ConceptExplainerPanel } from './ConceptExplainerModal';
import { MathText } from './MathText';

type LectureTab =
  | 'cards'
  | 'chat'
  | 'teach'
  | 'map'
  | 'visuals'
  | 'quiz'
  | 'podcast'
  | 'transcript'
  | 'resources';

interface LectureWorkspaceProps {
  lecture: Lecture;
  subjectName: string;
  cards: Flashcard[];
  resources: StudyResource[];
  initialTab?: LectureTab;
  initialFilterTopic?: string | null;
  initialOnlyWeak?: boolean;
  onBack: () => void;
  onOpenDownloads?: () => void;
  onReviewCard: (card: Flashcard, quality: ReviewQuality) => Promise<void>;
  onCardRewriteSaved: (cardId: string, patch: { rewrittenHint?: string; question?: string; answer?: string }) => Promise<void>;
  onTranslateDeck: (targetLang: SupportedLang) => Promise<void>;
  onMindMapUpdated?: (mindMap: NonNullable<Lecture['mindMap']>) => Promise<void>;
  onShareDeck: () => Promise<string>;
  onAddResource: (input: { title: string; url?: string; note?: string }) => Promise<void>;
  onDeleteResource: (id: string) => Promise<void>;
}

export function LectureWorkspace({
  lecture,
  subjectName,
  cards,
  resources,
  initialTab = 'cards',
  initialFilterTopic = null,
  initialOnlyWeak = false,
  onBack,
  onOpenDownloads,
  onReviewCard,
  onCardRewriteSaved,
  onTranslateDeck,
  onMindMapUpdated,
  onShareDeck,
  onAddResource,
  onDeleteResource,
}: LectureWorkspaceProps) {
  const [tab, setTab] = useState<LectureTab>(initialTab);
  const [seekSec, setSeekSec] = useState(0);
  const [seekKey, setSeekKey] = useState(0);
  const [showConfused, setShowConfused] = useState(false);
  const [filterTopic, setFilterTopic] = useState<string | null>(initialFilterTopic);
  const [onlyWeak, setOnlyWeak] = useState<boolean>(initialOnlyWeak);
  const [translating, setTranslating] = useState(false);
  const [shareMsg, setShareMsg] = useState('');
  const [offlineSaved, setOfflineSaved] = useState(() => isDeckSavedOffline(lecture.id));
  const [exportNote, setExportNote] = useState('');
  const [showDownloadMenu, setShowDownloadMenu] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [visuals, setVisuals] = useState<LectureVisual[]>(() =>
    loadLectureVisuals<LectureVisual>(lecture.id),
  );
  const [visualConcept, setVisualConcept] = useState('');
  const [explainerModal, setExplainerModal] = useState<{
    open: boolean;
    concept: string;
    mode: 'guide' | 'image' | 'mindmap';
  }>({ open: false, concept: '', mode: 'guide' });

  useEffect(() => {
    setVisuals(loadLectureVisuals<LectureVisual>(lecture.id));
  }, [lecture.id]);

  const logDownload = (format: DownloadFormatTag) => {
    recordDownloadedPack(lecture, subjectName, cards, visuals, format);
  };

  const handleAddVisual = (item: LectureVisual) => {
    setVisuals((prev) => {
      const next = [item, ...prev].slice(0, 20);
      saveLectureVisuals(lecture.id, next);
      return next;
    });
  };

  const handleDeleteVisual = (id: string) => {
    setVisuals((prev) => {
      const next = prev.filter((v) => v.id !== id);
      saveLectureVisuals(lecture.id, next);
      return next;
    });
  };

  const jumpToTimestamp = (seconds: number) => {
    setSeekSec(Math.max(0, Math.floor(seconds)));
    setSeekKey((k) => k + 1);
  };

  const handleToggleOffline = () => {
    if (offlineSaved) {
      removeDeckOffline(lecture.id);
      removeDownloadedPack(lecture.id);
      setOfflineSaved(false);
    } else {
      saveDeckOffline(lecture, cards);
      logDownload('Offline');
      setOfflineSaved(true);
    }
  };

  const handleShare = async () => {
    try {
      const shareId = await onShareDeck();
      const link = `${window.location.origin}/?share=${encodeURIComponent(shareId)}`;
      await navigator.clipboard.writeText(link).catch(() => {});
      setShareMsg(`Share link copied (${shareId.slice(-6)})`);
      setTimeout(() => setShareMsg(''), 3500);
    } catch {
      setShareMsg('Could not create share link.');
    }
  };

  const downloadTextFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    setExportNote(`Exported ${filename}`);
    setTimeout(() => setExportNote(''), 2500);
  };

  const tabs: Array<{ id: LectureTab; label: string }> = [
    { id: 'cards', label: 'Flashcards' },
    { id: 'chat', label: 'Chat' },
    { id: 'teach', label: 'Teach Back' },
    { id: 'map', label: 'Mind Map' },
    { id: 'visuals', label: visuals.length ? `Visuals (${visuals.length})` : 'Visuals' },
    { id: 'quiz', label: 'Quiz' },
    { id: 'podcast', label: 'Podcast' },
    { id: 'transcript', label: 'Theory Notes' },
    { id: 'resources', label: 'Resources' },
  ];

  const embedSrc = lecture.youtubeId
    ? `https://www.youtube-nocookie.com/embed/${lecture.youtubeId}?start=${seekSec}&autoplay=${seekKey > 0 ? 1 : 0}&rel=0`
    : null;

  const sourceLabel =
    lecture.transcriptSource === 'captions'
      ? 'YouTube captions'
      : lecture.transcriptSource === 'web_grounded'
        ? 'Direct video analysis'
        : lecture.transcriptSource === 'transcribe'
          ? 'Audio transcription'
          : lecture.transcriptSource === 'manual'
            ? 'Pasted transcript'
            : 'Starter deck';

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-wrap items-start justify-between gap-4 bg-[rgba(255,255,255,0.95)] border border-[#D8E7EA] rounded-2xl p-5">
        <div className="space-y-1 max-w-3xl">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475467] hover:text-[#101828]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to library
          </button>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#101828] text-balance">
            {lecture.title}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#667085] tabular-nums">
            <span>{subjectName}</span>
            <span aria-hidden="true">·</span>
            <span>{cards.length} cards</span>
            <span aria-hidden="true">·</span>
            <span>{lecture.language.toUpperCase()}</span>
            <span aria-hidden="true">·</span>
            <span>{sourceLabel}</span>
            {lecture.channelTitle && (
              <>
                <span aria-hidden="true">·</span>
                <span>{lecture.channelTitle}</span>
              </>
            )}
          </div>
        </div>

        {/* Deck utility controls */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs border border-[#E4E7EC] bg-white rounded-lg">
            {translating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F4C5C]" />
            ) : (
              <Globe className="w-3.5 h-3.5 text-[#475467]" />
            )}
            <select
              value={lecture.language}
              disabled={translating}
              onChange={async (e) => {
                setTranslating(true);
                try {
                  await onTranslateDeck(e.target.value as SupportedLang);
                } finally {
                  setTranslating(false);
                }
              }}
              aria-label="Translate deck language"
              className="bg-transparent text-xs font-medium text-[#101828] focus:outline-none"
            >
              <option value="en">English</option>
              <option value="ta">Tamil</option>
              <option value="hi">Hindi</option>
            </select>
          </label>

          <button
            type="button"
            onClick={handleToggleOffline}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap ${
              offlineSaved
                ? 'border-[#047857] bg-[#ECFDF5] text-[#065F46]'
                : 'border-[#E4E7EC] bg-white text-[#475467] hover:text-[#101828]'
            }`}
          >
            {offlineSaved ? <Check className="w-3.5 h-3.5" /> : <HardDrive className="w-3.5 h-3.5" />}
            {offlineSaved ? 'Saved offline' : 'Save offline'}
          </button>

          <button
            type="button"
            onClick={() => void handleShare()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E4E7EC] bg-white text-[#475467] hover:text-[#101828] rounded-lg whitespace-nowrap"
          >
            <Share2 className="w-3.5 h-3.5" />
            Share
          </button>

          <div className="relative">
            <button
              type="button"
              disabled={exportBusy}
              onClick={() => setShowDownloadMenu((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] whitespace-nowrap disabled:opacity-50"
            >
              {exportBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
              Download study pack
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            {showDownloadMenu && (
              <div
                className="absolute right-0 mt-1.5 w-72 bg-white border border-[#E4E7EC] rounded-xl shadow-lg p-1.5 z-40 text-left space-y-0.5"
                onMouseLeave={() => setShowDownloadMenu(false)}
              >
                <button
                  type="button"
                  onClick={async () => {
                    setShowDownloadMenu(false);
                    setExportBusy(true);
                    try {
                      await downloadFullStudyPackPDF(lecture, cards, visuals);
                      logDownload('PDF');
                      setExportNote('Downloaded & saved Study Pack PDF to Downloads Hub.');
                      setTimeout(() => setExportNote(''), 3500);
                    } finally {
                      setExportBusy(false);
                    }
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#EBF3F5] flex items-start gap-2.5"
                >
                  <FileDown className="w-4 h-4 text-[#0F4C5C] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-semibold text-[#101828]">Full Study Pack (PDF)</p>
                    <p className="text-[11px] text-[#667085]">Theory, formulas, mind map, visuals & cards</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowDownloadMenu(false);
                    downloadPrintableStudyPackHTML(lecture, cards, visuals);
                    logDownload('HTML');
                    setExportNote('Downloaded & saved KaTeX Study Pack to Downloads Hub.');
                    setTimeout(() => setExportNote(''), 3500);
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#EBF3F5] flex items-start gap-2.5"
                >
                  <FileText className="w-4 h-4 text-[#047857] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-semibold text-[#101828]">Math & Diagrams Pack (.html)</p>
                    <p className="text-[11px] text-[#667085]">Best for exact equations — open & print to PDF</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowDownloadMenu(false);
                    downloadTextFile(
                      exportFullStudyPackMarkdown(lecture, cards),
                      `${lecture.title.replace(/[^a-z0-9]+/gi, '_')}_full_notes.md`,
                      'text/markdown',
                    );
                    logDownload('MD');
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#EBF3F5] flex items-start gap-2.5"
                >
                  <Download className="w-4 h-4 text-[#475467] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-semibold text-[#101828]">Full Notes & LaTeX (.md)</p>
                    <p className="text-[11px] text-[#667085]">For Notion, Obsidian & Markdown editors</p>
                  </div>
                </button>
                <div className="border-t border-[#E4E7EC] my-1" />
                <button
                  type="button"
                  onClick={() => {
                    setShowDownloadMenu(false);
                    downloadCheatSheetPDF(lecture, cards);
                    logDownload('Cards PDF');
                    setExportNote('Downloaded & saved Flashcards PDF to Downloads Hub.');
                    setTimeout(() => setExportNote(''), 2500);
                  }}
                  className="w-full text-left px-3 py-1.5 rounded-lg hover:bg-[#F8FAFC] text-xs text-[#475467] flex items-center gap-2"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  Flashcards only (PDF)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowDownloadMenu(false);
                    downloadTextFile(
                      exportCardsToAnkiTSV(cards, lecture.title),
                      `${lecture.title.replace(/[^a-z0-9]+/gi, '_')}_anki.tsv`,
                      'text/tab-separated-values',
                    );
                    logDownload('Anki');
                  }}
                  className="w-full text-left px-3 py-1.5 rounded-lg hover:bg-[#F8FAFC] text-xs text-[#475467] flex items-center gap-2"
                >
                  <Download className="w-3.5 h-3.5" />
                  Anki deck (.tsv)
                </button>
                {onOpenDownloads && (
                  <>
                    <div className="border-t border-[#E4E7EC] my-1" />
                    <button
                      type="button"
                      onClick={() => {
                        setShowDownloadMenu(false);
                        onOpenDownloads();
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg bg-[#F0F9FA] hover:bg-[#EBF3F5] text-xs font-semibold text-[#0F4C5C] flex items-center gap-2"
                    >
                      <FolderDown className="w-3.5 h-3.5" />
                      Open Downloads Hub
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {(shareMsg || exportNote) && (
        <p className="text-xs font-medium text-[#047857]">{shareMsg || exportNote}</p>
      )}

      {/* Split Workspace: Video Player + Summary (Left) | Interactive Study Tabs (Right) */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 space-y-4">
          {embedSrc ? (
            <div className="bg-black rounded-xl overflow-hidden aspect-video border border-[#E4E7EC]">
              <iframe
                key={`${lecture.youtubeId}_${seekSec}_${seekKey}`}
                src={embedSrc}
                title={lecture.title}
                className="w-full h-full"
                referrerPolicy="strict-origin-when-cross-origin"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            </div>
          ) : (
            <div className="bg-white border border-[#E4E7EC] rounded-xl p-6 text-sm text-[#475467]">
              Audio / transcript deck · timestamps link directly to the topic segments below.
            </div>
          )}

          {/* Confusion Detector trigger + direct YouTube timestamp link */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-xs text-[#667085] font-mono tabular-nums">
              <span>Current marker: {formatTimestamp(seekSec)}</span>
              {lecture.youtubeId && (
                <a
                  href={`https://www.youtube.com/watch?v=${lecture.youtubeId}&t=${seekSec}s`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1 font-sans text-[#0F4C5C] hover:underline"
                >
                  <ExternalLink className="w-3 h-3" />
                  Watch on YouTube
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowConfused((s) => !s)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A] rounded-lg hover:bg-[#FEF3C7] transition-colors whitespace-nowrap"
            >
              <AlertCircle className="w-3.5 h-3.5" />
              I’m lost here
            </button>
          </div>

          {showConfused && (
            <ConfusionPanel
              lecture={lecture}
              currentSec={seekSec}
              onClose={() => setShowConfused(false)}
            />
          )}

          <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-5 space-y-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-[#101828]">Lecture summary</h2>
                <button
                  type="button"
                  onClick={() =>
                    setExplainerModal({ open: true, concept: lecture.title, mode: 'guide' })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] rounded-lg hover:bg-[#FEF3C7]"
                >
                  <Sparkles className="w-3 h-3" />
                  Explain simply
                </button>
              </div>
              <MathText text={lecture.summary} className="text-sm text-[#475467] leading-relaxed" />
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    setExplainerModal({
                      open: true,
                      concept: cards[0]?.topic || lecture.title,
                      mode: 'image',
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#EBF3F5] text-[#0F4C5C] rounded-lg hover:bg-[#D5E9EE]"
                >
                  <ImageIcon className="w-3 h-3" />
                  Explain by image
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setExplainerModal({
                      open: true,
                      concept: cards[0]?.topic || lecture.title,
                      mode: 'mindmap',
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#F8FAFC] text-[#334155] border border-[#CBD5E1] rounded-lg hover:bg-[#EBF3F5]"
                >
                  <GitBranch className="w-3 h-3" />
                  Explain by mind map
                </button>
              </div>
            </div>
            {lecture.segments.length > 0 && (
              <div className="pt-3 border-t border-[#E4E7EC] space-y-2">
                <h3 className="text-xs font-medium text-[#667085]">Chapters</h3>
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {lecture.segments.map((seg) => (
                    <button
                      key={seg.index}
                      type="button"
                      onClick={() => jumpToTimestamp(seg.startSec)}
                      className="w-full text-left flex items-center justify-between gap-2 text-xs py-1 hover:text-[#0F4C5C] transition-colors"
                    >
                      <span className="text-[#101828] hover:text-[#0F4C5C] truncate">{seg.title}</span>
                      <span className="font-mono tabular-nums text-[#0F4C5C] shrink-0">
                        {formatTimestamp(seg.startSec)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {lecture.keyTerms.length > 0 && (
              <p className="text-xs text-[#667085] leading-relaxed pt-2 border-t border-[#E4E7EC]">
                Key terms: {lecture.keyTerms.join(' · ')}
              </p>
            )}
          </div>
        </div>

        {/* Right interactive study deck */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center gap-1 p-1 bg-[#F2F4F7] rounded-lg overflow-x-auto">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  tab === t.id
                    ? 'bg-white text-[#101828] shadow-xs'
                    : 'text-[#475467] hover:text-[#101828]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'cards' && (
            <FlashcardStage
              cards={cards}
              language={lecture.language}
              onReview={onReviewCard}
              onJumpToTimestamp={jumpToTimestamp}
              onCardRewriteSaved={onCardRewriteSaved}
              filterTopic={filterTopic}
              onlyWeak={onlyWeak}
              onClearFilter={() => {
                setFilterTopic(null);
                setOnlyWeak(false);
              }}
            />
          )}

          {tab === 'chat' && (
            <LectureChat lecture={lecture} onJumpToTimestamp={jumpToTimestamp} />
          )}

          {tab === 'teach' && <TeachBackView lecture={lecture} cards={cards} />}

          {tab === 'map' && (
            <KnowledgeGapMap
              lecture={lecture}
              cards={cards}
              onSelectTopic={(topic) => {
                setFilterTopic(topic);
                setOnlyWeak(false);
                setTab('cards');
              }}
              onJumpToTimestamp={jumpToTimestamp}
              onCreateVisual={(topic) => {
                setVisualConcept(topic);
                setTab('visuals');
              }}
              onMindMapUpdated={onMindMapUpdated}
            />
          )}

          {tab === 'visuals' && (
            <VisualNotesView
              lecture={lecture}
              visuals={visuals}
              defaultConcept={visualConcept}
              onAddVisual={handleAddVisual}
              onDeleteVisual={handleDeleteVisual}
            />
          )}

          {tab === 'quiz' && (
            <PracticeTestView cards={cards} onJumpToTimestamp={jumpToTimestamp} />
          )}

          {tab === 'podcast' && <PodcastView lecture={lecture} cards={cards} />}

          {tab === 'transcript' && (
            <div className="bg-[rgba(255,255,255,0.96)] border border-[#E4E7EC] rounded-xl divide-y divide-[#E4E7EC]">
              {lecture.segments.map((seg) => (
                <div key={seg.index} className="p-5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#101828]">{seg.title}</h3>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExplainerModal({ open: true, concept: seg.title, mode: 'image' })
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-[#EBF3F5] text-[#0F4C5C] rounded hover:bg-[#D5E9EE]"
                      >
                        <ImageIcon className="w-3 h-3" />
                        Visual
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setExplainerModal({ open: true, concept: seg.title, mode: 'mindmap' })
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] rounded hover:bg-[#FEF3C7]"
                      >
                        <GitBranch className="w-3 h-3" />
                        Mind map
                      </button>
                      <button
                        type="button"
                        onClick={() => jumpToTimestamp(seg.startSec)}
                        className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-[#0F4C5C] hover:underline shrink-0"
                      >
                        <Play className="w-3 h-3" />
                        {formatTimestamp(seg.startSec)}
                      </button>
                    </div>
                  </div>
                  {seg.summary && (
                    <MathText text={seg.summary} className="text-xs text-[#667085] italic" />
                  )}
                  <MathText text={seg.text} className="text-sm text-[#475467] leading-relaxed" />
                </div>
              ))}
            </div>
          )}

          {tab === 'resources' && (
            <ResourcesView
              resources={resources}
              onAddResource={onAddResource}
              onDeleteResource={onDeleteResource}
            />
          )}
        </div>
      </div>

      {explainerModal.open && (
        <ConceptExplainerPanel
          variant="modal"
          initialConcept={explainerModal.concept}
          initialMode={explainerModal.mode}
          lectureTitle={lecture.title}
          contextText={`${lecture.summary}\n${lecture.segments.slice(0, 3).map((s) => `${s.title}: ${s.summary}`).join('\n')}`}
          language={lecture.language}
          suggestedTopics={Array.from(
            new Set([
              ...cards.map((c) => c.topic),
              ...lecture.segments.map((s) => s.title),
              ...lecture.keyTerms,
            ]),
          )
            .filter(Boolean)
            .slice(0, 8)}
          onClose={() => setExplainerModal((s) => ({ ...s, open: false }))}
          onSaveVisual={(vis) => handleAddVisual(vis)}
        />
      )}
    </div>
  );
}
