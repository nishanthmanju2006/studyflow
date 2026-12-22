import React, { useRef, useState } from 'react';
import {
  Download,
  ImagePlus,
  Link2,
  Loader2,
  Maximize2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { Lecture, LectureVisual } from '../types';
import { isSafeHttpUrl } from '../lib/sm2';

export function svgToDataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

async function compressImageFile(file: File): Promise<string> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1200;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawUrl);
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => resolve(rawUrl);
    img.src = rawUrl;
  });
}

const DIAGRAM_TYPES: Array<{ id: NonNullable<LectureVisual['diagramType']>; label: string }> = [
  { id: 'auto', label: 'Auto layout' },
  { id: 'flowchart', label: 'Flowchart' },
  { id: 'math_plot', label: 'Math plot / graph' },
  { id: 'concept_map', label: 'Concept diagram' },
  { id: 'comparison', label: 'Comparison' },
  { id: 'architecture', label: 'Architecture' },
];

export function VisualNotesView({
  lecture,
  visuals,
  defaultConcept = '',
  onAddVisual,
  onDeleteVisual,
}: {
  lecture: Lecture;
  visuals: LectureVisual[];
  defaultConcept?: string;
  onAddVisual: (visual: LectureVisual) => void;
  onDeleteVisual: (id: string) => void;
}) {
  const [concept, setConcept] = useState(defaultConcept || lecture.keyTerms[0] || lecture.segments[0]?.title || '');
  const [diagramType, setDiagramType] = useState<NonNullable<LectureVisual['diagramType']>>('auto');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');

  const [imgTitle, setImgTitle] = useState('');
  const [imgUrl, setImgUrl] = useState('');
  const [imgCaption, setImgCaption] = useState('');
  const [showUrlForm, setShowUrlForm] = useState(false);
  const [lightbox, setLightbox] = useState<LectureVisual | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const quickTopics = Array.from(
    new Set([
      ...lecture.segments.map((s) => s.title).slice(0, 4),
      ...lecture.keyTerms.slice(0, 4),
    ]),
  ).slice(0, 6);

  const handleGenerate = async (targetConcept?: string) => {
    const query = (targetConcept ?? concept).trim();
    if (!query || generating) return;
    setGenerating(true);
    setError('');
    try {
      const contextSeg = lecture.segments.find(
        (s) =>
          s.title.toLowerCase().includes(query.toLowerCase()) ||
          query.toLowerCase().includes(s.title.toLowerCase()),
      );
      const res = await fetch('/api/lecture/visual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          concept: query,
          lectureTitle: lecture.title,
          context: contextSeg ? `${contextSeg.summary}\n${contextSeg.text.slice(0, 900)}` : lecture.summary,
          diagramType,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not generate diagram.');

      const created: LectureVisual = {
        id: `vis_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        title: String(data.title || query),
        caption: String(data.caption || ''),
        topic: query,
        kind: 'svg',
        diagramType,
        svg: String(data.svg),
        createdAt: Date.now(),
      };
      onAddVisual(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Diagram generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please select a PNG, JPG, or WebP image file.');
      return;
    }
    setError('');
    try {
      const dataUrl = await compressImageFile(file);
      onAddVisual({
        id: `vis_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        title: file.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Uploaded study image',
        caption: 'Attached study note / diagram image',
        kind: 'image',
        imageUrl: dataUrl,
        createdAt: Date.now(),
      });
    } catch {
      setError('Could not load the selected image.');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleAddUrl = (e: React.FormEvent) => {
    e.preventDefault();
    if (!imgUrl.trim() || !isSafeHttpUrl(imgUrl)) {
      setError('Enter a valid https:// image URL.');
      return;
    }
    setError('');
    onAddVisual({
      id: `vis_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      title: imgTitle.trim() || 'Linked reference diagram',
      caption: imgCaption.trim() || undefined,
      kind: 'image',
      imageUrl: imgUrl.trim(),
      createdAt: Date.now(),
    });
    setImgTitle('');
    setImgUrl('');
    setImgCaption('');
    setShowUrlForm(false);
  };

  const downloadVisual = (v: LectureVisual) => {
    const a = document.createElement('a');
    if (v.kind === 'svg' && v.svg) {
      const blob = new Blob([v.svg], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(blob);
      a.href = url;
      a.download = `${v.title.replace(/[^a-z0-9]+/gi, '_')}.svg`;
      a.click();
      URL.revokeObjectURL(url);
    } else if (v.imageUrl) {
      a.href = v.imageUrl;
      a.download = `${v.title.replace(/[^a-z0-9]+/gi, '_')}.jpg`;
      a.click();
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-[#E4E7EC] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-semibold text-[#101828]">Visual learning & diagrams</h3>
            <p className="text-xs text-[#667085] mt-0.5">
              Generate crisp labeled diagrams, math plots, and flowcharts—or attach photos of whiteboards and notes. All visuals are included in your downloadable Study Pack.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleFileUpload(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E4E7EC] bg-white rounded-lg hover:bg-[#F2F4F7] whitespace-nowrap"
            >
              <ImagePlus className="w-3.5 h-3.5 text-[#0F4C5C]" />
              Upload image
            </button>
            <button
              type="button"
              onClick={() => setShowUrlForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E4E7EC] bg-white rounded-lg hover:bg-[#F2F4F7] whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5 text-[#0F4C5C]" />
              Paste image URL
            </button>
          </div>
        </div>

        {/* AI Diagram Generator Form */}
        <div className="grid sm:grid-cols-12 gap-2.5">
          <input
            type="text"
            value={concept}
            onChange={(e) => setConcept(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleGenerate();
              }
            }}
            placeholder="Concept to visualize (e.g. Backpropagation graph, Matrix multiplication, Cell cycle)..."
            className="sm:col-span-6 px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg focus:outline-none focus:border-[#0F4C5C]"
          />
          <select
            value={diagramType}
            onChange={(e) => setDiagramType(e.target.value as NonNullable<LectureVisual['diagramType']>)}
            aria-label="Diagram style"
            className="sm:col-span-3 px-2.5 py-2 text-sm border border-[#E4E7EC] rounded-lg bg-white"
          >
            {DIAGRAM_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={generating || !concept.trim()}
            onClick={() => void handleGenerate()}
            className="sm:col-span-3 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] disabled:opacity-50 whitespace-nowrap"
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {generating ? 'Drawing...' : 'Create diagram'}
          </button>
        </div>

        {/* Quick one-tap topic suggestions */}
        {quickTopics.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#667085] mr-1">Quick ideas:</span>
            {quickTopics.map((t) => (
              <button
                key={t}
                type="button"
                disabled={generating}
                onClick={() => {
                  setConcept(t);
                  void handleGenerate(t);
                }}
                className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#EBF3F5] text-[#0F4C5C] hover:bg-[#DCE9EC] transition-colors disabled:opacity-50"
              >
                + {t.length > 26 ? `${t.slice(0, 25)}…` : t}
              </button>
            ))}
          </div>
        )}

        {/* Paste image URL form */}
        {showUrlForm && (
          <form onSubmit={handleAddUrl} className="grid sm:grid-cols-3 gap-2.5 pt-3 border-t border-[#E4E7EC]">
            <input
              type="text"
              value={imgTitle}
              onChange={(e) => setImgTitle(e.target.value)}
              placeholder="Diagram title"
              className="px-3 py-2 text-xs border border-[#E4E7EC] rounded-lg"
            />
            <input
              type="url"
              value={imgUrl}
              onChange={(e) => setImgUrl(e.target.value)}
              placeholder="https://example.com/diagram.png"
              required
              className="px-3 py-2 text-xs border border-[#E4E7EC] rounded-lg"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={imgCaption}
                onChange={(e) => setImgCaption(e.target.value)}
                placeholder="Caption (optional)"
                className="flex-1 px-3 py-2 text-xs border border-[#E4E7EC] rounded-lg"
              />
              <button
                type="submit"
                className="px-3 py-2 text-xs font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] whitespace-nowrap"
              >
                Add
              </button>
            </div>
          </form>
        )}

        {error && <p className="text-xs text-[#B91C1C]">{error}</p>}
      </div>

      {/* Gallery */}
      {visuals.length === 0 ? (
        <div className="bg-white border border-dashed border-[#CBD5E1] rounded-xl p-8 text-center space-y-1">
          <p className="text-sm font-medium text-[#101828]">No visual diagrams added yet</p>
          <p className="text-xs text-[#667085]">
            Click a quick idea above to generate an educational diagram or upload a photo of your notes.
          </p>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 gap-4">
          {visuals.map((v) => {
            const src = v.kind === 'svg' && v.svg ? svgToDataUrl(v.svg) : v.imageUrl || '';
            return (
              <div key={v.id} className="bg-white border border-[#E4E7EC] rounded-xl overflow-hidden flex flex-col">
                <div className="bg-[#F8FAFC] border-b border-[#E4E7EC] p-2 flex items-center justify-center min-h-[190px] relative group">
                  <img
                    src={src}
                    alt={v.title}
                    className="max-h-[240px] w-full object-contain rounded"
                  />
                  <button
                    type="button"
                    onClick={() => setLightbox(v)}
                    className="p-1.5 bg-white/95 border border-[#E4E7EC] rounded-lg text-[#475467] hover:text-[#0F4C5C] absolute top-2 right-2 opacity-90 hover:opacity-100"
                    aria-label="Preview full size"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="p-4 flex-1 flex flex-col justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-[#101828]">{v.title}</h4>
                    {v.caption && <p className="text-xs text-[#475467] mt-1 leading-relaxed">{v.caption}</p>}
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-[#E4E7EC] text-xs">
                    <span className="text-[#667085]">
                      {v.kind === 'svg' ? 'AI diagram (SVG)' : 'Attached image'}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => downloadVisual(v)}
                        className="inline-flex items-center gap-1 text-[#0F4C5C] hover:underline font-medium"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteVisual(v.id)}
                        className="p-1 text-[#94A3B8] hover:text-[#B91C1C]"
                        aria-label={`Remove ${v.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Full-size preview modal */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/85 p-4 flex items-center justify-center"
          onClick={() => setLightbox(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-4xl w-full p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="font-display text-lg font-semibold text-[#101828]">{lightbox.title}</h4>
                {lightbox.caption && <p className="text-xs text-[#475467] mt-0.5">{lightbox.caption}</p>}
              </div>
              <button
                type="button"
                onClick={() => setLightbox(null)}
                className="p-1.5 text-[#667085] hover:text-[#101828]"
                aria-label="Close preview"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-[#F8FAFC] border border-[#E4E7EC] rounded-xl p-3 flex items-center justify-center max-h-[70vh] overflow-auto">
              <img
                src={lightbox.kind === 'svg' && lightbox.svg ? svgToDataUrl(lightbox.svg) : lightbox.imageUrl || ''}
                alt={lightbox.title}
                className="max-w-full max-h-[64vh] object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
