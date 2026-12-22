import { jsPDF } from 'jspdf';
import type { Flashcard, Lecture, LectureVisual } from '../types';
import { formatTimestamp } from './sm2';
import {
  extractLatexFormulas,
  latexToReadableText,
  renderMathToHtmlString,
} from '../components/MathText';
import { svgToDataUrl } from '../components/VisualNotesView';

async function rasterizeVisualToPng(visual: LectureVisual): Promise<string | null> {
  const src = visual.kind === 'svg' && visual.svg ? svgToDataUrl(visual.svg) : visual.imageUrl || '';
  if (!src) return null;

  if (visual.kind === 'image' && src.startsWith('data:image/')) {
    return src;
  }

  return new Promise<string | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = 800;
        const h = Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * w) || 460;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function collectEquations(lecture: Lecture, cards: Flashcard[]): string[] {
  const pool: string[] = [
    lecture.summary || '',
    ...lecture.segments.flatMap((s) => [s.summary || '', s.text || '']),
    ...(lecture.mindMap?.nodes || []).map((n) => (n.formula ? `$$${n.formula}$$` : '')),
    ...cards.flatMap((c) => [c.question, c.answer, c.rewrittenHint || '']),
  ];
  return extractLatexFormulas(pool);
}

/**
 * Downloads a FULL Study Pack PDF containing:
 * Summary, Complete Theory Chapters, Key Equations/Formulas, Mind Map Hierarchy & Takeaways,
 * Visual Diagrams / Attached Images, Key Terms, and Flashcards.
 */
export async function downloadFullStudyPackPDF(
  lecture: Lecture,
  cards: Flashcard[],
  visuals: LectureVisual[] = [],
): Promise<void> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 42;
  const maxWidth = pageW - margin * 2;
  let y = 52;

  const ensureSpace = (needed = 44) => {
    if (y + needed > pageH - 48) {
      doc.addPage();
      y = 50;
    }
  };

  const sectionHeading = (title: string) => {
    ensureSpace(44);
    y += 8;
    doc.setDrawColor(15, 76, 92);
    doc.setLineWidth(1.2);
    doc.line(margin, y, pageW - margin, y);
    y += 16;
    doc.setTextColor(15, 76, 92);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(title, margin, y);
    y += 16;
    doc.setTextColor(16, 24, 40);
  };

  // Header
  doc.setFillColor(15, 76, 92);
  doc.rect(0, 0, pageW, 18, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(19);
  doc.setTextColor(16, 24, 40);
  const titleLines = doc.splitTextToSize(lecture.title, maxWidth);
  doc.text(titleLines, margin, y);
  y += titleLines.length * 22 + 4;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(100, 110, 125);
  doc.text(
    `StudyFlow Complete Study Pack  ·  ${lecture.segments.length} theory chapters  ·  ${cards.length} flashcards  ·  ${visuals.length} visuals  ·  ${lecture.language.toUpperCase()}`,
    margin,
    y,
  );
  y += 14;
  if (lecture.channelTitle) {
    doc.text(`Source: ${lecture.channelTitle}`, margin, y);
    y += 12;
  }

  // 1. Summary
  sectionHeading('1. Executive Summary');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const sumLines = doc.splitTextToSize(latexToReadableText(lecture.summary || 'No summary provided.'), maxWidth);
  doc.text(sumLines, margin, y);
  y += sumLines.length * 14 + 8;

  // 2. Theory Chapters & Notes
  if (lecture.segments.length > 0) {
    sectionHeading('2. Theory Notes & Lecture Chapters');
    lecture.segments.forEach((seg) => {
      ensureSpace(64);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(16, 24, 40);
      const segTitle = doc.splitTextToSize(
        `[${formatTimestamp(seg.startSec)} – ${formatTimestamp(seg.endSec)}]  ${seg.title}`,
        maxWidth,
      );
      doc.text(segTitle, margin, y);
      y += segTitle.length * 13 + 3;

      if (seg.summary) {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(9.5);
        doc.setTextColor(71, 84, 103);
        const sLines = doc.splitTextToSize(latexToReadableText(seg.summary), maxWidth - 8);
        doc.text(sLines, margin + 8, y);
        y += sLines.length * 12.5 + 3;
      }

      if (seg.text) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.5);
        doc.setTextColor(30, 41, 59);
        const bodyLines = doc.splitTextToSize(latexToReadableText(seg.text), maxWidth - 8);
        for (let i = 0; i < bodyLines.length; i++) {
          ensureSpace(16);
          doc.text(bodyLines[i], margin + 8, y);
          y += 12.5;
        }
        y += 6;
      }
      y += 4;
    });
  }

  // 3. Key Equations & Formulas
  const formulas = collectEquations(lecture, cards);
  if (formulas.length > 0) {
    sectionHeading('3. Key Formulas & Mathematical Expressions');
    doc.setFont('courier', 'normal');
    doc.setFontSize(9.5);
    formulas.forEach((eq, i) => {
      ensureSpace(24);
      const line = doc.splitTextToSize(`${i + 1}.  ${latexToReadableText(`$$${eq}$$`)}`, maxWidth - 12);
      doc.setFillColor(242, 247, 248);
      doc.rect(margin, y - 10, maxWidth, line.length * 13 + 6, 'F');
      doc.setTextColor(15, 76, 92);
      doc.text(line, margin + 8, y);
      y += line.length * 13 + 10;
    });
    doc.setTextColor(16, 24, 40);
    doc.setFont('helvetica', 'normal');
  }

  // 4. Mind Map Outline & Important Concepts
  const mapNodes = lecture.mindMap?.nodes || [];
  if (mapNodes.length > 0) {
    sectionHeading('4. Mind Map & Important Concept Breakdown');
    mapNodes.forEach((n) => {
      ensureSpace(42);
      const indent = margin + n.level * 14;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(n.level === 0 ? 11 : 10);
      doc.setTextColor(16, 24, 40);
      doc.text(`• ${n.label}${n.topic && n.topic !== n.label ? ` (${n.topic})` : ''}`, indent, y);
      y += 13;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.2);
      doc.setTextColor(71, 84, 103);
      if (n.theory) {
        const tLines = doc.splitTextToSize(latexToReadableText(n.theory), maxWidth - n.level * 14 - 12);
        doc.text(tLines, indent + 10, y);
        y += tLines.length * 12 + 2;
      }
      if (n.formula) {
        doc.setFont('courier', 'normal');
        doc.setTextColor(15, 76, 92);
        const fLines = doc.splitTextToSize(`Formula: ${latexToReadableText(`$${n.formula}$`)}`, maxWidth - n.level * 14 - 12);
        doc.text(fLines, indent + 10, y);
        y += fLines.length * 12 + 2;
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(71, 84, 103);
      }
      if (n.keyPoint) {
        const kLines = doc.splitTextToSize(`Exam tip: ${latexToReadableText(n.keyPoint)}`, maxWidth - n.level * 14 - 12);
        doc.text(kLines, indent + 10, y);
        y += kLines.length * 12 + 2;
      }
      if (n.keyTerms && n.keyTerms.length > 0) {
        doc.setTextColor(100, 110, 125);
        doc.text(`Terms: ${n.keyTerms.join(', ')}`, indent + 10, y);
        y += 12;
      }
      y += 4;
    });
  }

  // 5. Visual Diagrams & Images
  if (visuals.length > 0) {
    sectionHeading('5. Visual Learning Diagrams & Images');
    for (const v of visuals) {
      const png = await rasterizeVisualToPng(v);
      if (!png) continue;
      ensureSpace(275);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(16, 24, 40);
      doc.text(v.title, margin, y);
      y += 10;
      try {
        doc.addImage(png, png.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG', margin, y, maxWidth, 230);
        y += 238;
      } catch {
        // skip unsupported cross-origin image formats
      }
      if (v.caption) {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(8.8);
        doc.setTextColor(100, 110, 125);
        const capLines = doc.splitTextToSize(v.caption, maxWidth);
        doc.text(capLines, margin, y);
        y += capLines.length * 11 + 8;
      }
    }
  }

  // 6. Key Terms
  if (lecture.keyTerms.length > 0) {
    sectionHeading('6. Key Terms');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    const termLines = doc.splitTextToSize(lecture.keyTerms.join('  ·  '), maxWidth);
    doc.text(termLines, margin, y);
    y += termLines.length * 13 + 8;
  }

  // 7. Flashcards
  sectionHeading('7. Flashcards (Active Recall)');
  cards.forEach((c, idx) => {
    ensureSpace(78);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(16, 24, 40);
    const qLines = doc.splitTextToSize(
      `${idx + 1}. [${formatTimestamp(c.timestampSec)} · ${c.topic}]  ${latexToReadableText(c.question)}`,
      maxWidth,
    );
    doc.text(qLines, margin, y);
    y += qLines.length * 13 + 3;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(55, 65, 81);
    const aLines = doc.splitTextToSize(`Answer: ${latexToReadableText(c.answer)}`, maxWidth - 12);
    doc.text(aLines, margin + 12, y);
    y += aLines.length * 12.5 + 3;

    if (c.misconception) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8.8);
      doc.setTextColor(180, 83, 9);
      const mLines = doc.splitTextToSize(`Watch out: ${latexToReadableText(c.misconception)}`, maxWidth - 12);
      doc.text(mLines, margin + 12, y);
      y += mLines.length * 11.5 + 2;
    }
    if (c.rewrittenHint) {
      doc.setTextColor(15, 76, 92);
      const hLines = doc.splitTextToSize(`Hint: ${latexToReadableText(c.rewrittenHint)}`, maxWidth - 12);
      doc.text(hLines, margin + 12, y);
      y += hLines.length * 11.5 + 2;
    }
    y += 8;
    doc.setTextColor(16, 24, 40);
  });

  const safeName = lecture.title.replace(/[^a-z0-9]+/gi, '_').slice(0, 48) || 'studyflow_study_pack';
  doc.save(`${safeName}_full_study_pack.pdf`);
}

/**
 * Downloads a crisp standalone Printable HTML Study Pack featuring TRUE KaTeX-rendered math equations,
 * full theory chapters, mind map hierarchy, embedded visual SVG diagrams & photos, and flashcards.
 * Note: Uses KaTeX CDN stylesheet in the downloaded file for crisp typography when opened anywhere offline/online.
 */
export function downloadPrintableStudyPackHTML(
  lecture: Lecture,
  cards: Flashcard[],
  visuals: LectureVisual[] = [],
): void {
  const esc = (v: string) =>
    String(v || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const formulas = collectEquations(lecture, cards);
  const mapNodes = lecture.mindMap?.nodes || [];

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${esc(lecture.title)} — StudyFlow Complete Study Pack</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.css" />
  <style>
    body { font-family: system-ui, -apple-system, Segoe UI, sans-serif; color: #101828; max-width: 900px; margin: 0 auto; padding: 36px 28px; line-height: 1.6; background: #fff; }
    h1 { font-size: 28px; margin: 0 0 6px; color: #0F4C5C; }
    h2 { font-size: 19px; margin: 28px 0 12px; padding-bottom: 6px; border-bottom: 2px solid #0F4C5C; color: #0F4C5C; }
    .meta { font-size: 13px; color: #667085; margin-bottom: 22px; }
    .chapter, .card, .node, .visual { border: 1px solid #E4E7EC; border-radius: 10px; padding: 14px 18px; margin-bottom: 12px; break-inside: avoid; }
    .badge { display: inline-block; font-size: 11px; font-weight: 600; background: #EBF3F5; color: #0F4C5C; padding: 2px 8px; border-radius: 6px; margin-right: 6px; }
    .math-block { background: #F2F7F8; border: 1px solid #CFE3E7; border-radius: 8px; padding: 10px 14px; margin: 10px 0; text-align: center; overflow-x: auto; }
    .tip { font-size: 12.5px; color: #B45309; margin-top: 6px; }
    .visual img, .visual svg { max-width: 100%; height: auto; display: block; margin: 8px auto; border: 1px solid #E4E7EC; border-radius: 8px; }
    .terms span { display: inline-block; background: #F2F4F7; color: #334155; padding: 3px 9px; border-radius: 6px; font-size: 12px; margin: 3px 4px 3px 0; }
    .print-bar { text-align: right; margin-bottom: 16px; }
    .print-bar button { background: #0F4C5C; color: #fff; border: 0; border-radius: 8px; padding: 8px 16px; font-size: 13px; cursor: pointer; }
    @media print { .print-bar { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="print-bar"><button onclick="window.print()">Print / Save as PDF</button></div>
  <h1>${esc(lecture.title)}</h1>
  <div class="meta">StudyFlow Complete Study Pack · ${lecture.segments.length} Theory Chapters · ${cards.length} Flashcards · ${visuals.length} Visuals · ${lecture.language.toUpperCase()}${lecture.channelTitle ? ` · ${esc(lecture.channelTitle)}` : ''}</div>

  <h2>1. Summary</h2>
  <div>${renderMathToHtmlString(lecture.summary || '')}</div>

  ${
    lecture.segments.length > 0
      ? `<h2>2. Theory Notes & Lecture Chapters</h2>
  ${lecture.segments
    .map(
      (seg) => `<div class="chapter">
    <div><span class="badge">${formatTimestamp(seg.startSec)} – ${formatTimestamp(seg.endSec)}</span><strong>${esc(seg.title)}</strong></div>
    ${seg.summary ? `<p style="color:#475467;font-style:italic;margin:6px 0">${renderMathToHtmlString(seg.summary)}</p>` : ''}
    <div>${renderMathToHtmlString(seg.text || '')}</div>
  </div>`,
    )
    .join('\n')}`
      : ''
  }

  ${
    formulas.length > 0
      ? `<h2>3. Key Formulas & Equations</h2>
  ${formulas.map((f) => `<div class="math-block">${renderMathToHtmlString(`$$${f}$$`)}</div>`).join('\n')}`
      : ''
  }

  ${
    mapNodes.length > 0
      ? `<h2>4. Mind Map & Key Takeaways</h2>
  ${mapNodes
    .map(
      (n) => `<div class="node" style="margin-left:${n.level * 22}px">
    <strong>${esc(n.label)}</strong>${n.topic && n.topic !== n.label ? ` <span class="badge">${esc(n.topic)}</span>` : ''}
    ${n.theory ? `<p style="margin:6px 0 4px">${renderMathToHtmlString(n.theory)}</p>` : ''}
    ${n.formula ? `<div class="math-block">${renderMathToHtmlString(`$$${n.formula}$$`)}</div>` : ''}
    ${n.keyPoint ? `<div class="tip"><strong>Exam tip:</strong> ${renderMathToHtmlString(n.keyPoint)}</div>` : ''}
    ${n.keyTerms?.length ? `<div class="terms" style="margin-top:6px">${n.keyTerms.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
  </div>`,
    )
    .join('\n')}`
      : ''
  }

  ${
    visuals.length > 0
      ? `<h2>5. Visual Learning Diagrams & Images</h2>
  ${visuals
    .map(
      (v) => `<div class="visual">
    <strong>${esc(v.title)}</strong>
    ${v.kind === 'svg' && v.svg ? `<img src="${svgToDataUrl(v.svg)}" alt="${esc(v.title)}" />` : v.imageUrl ? `<img src="${esc(v.imageUrl)}" alt="${esc(v.title)}" />` : ''}
    ${v.caption ? `<p style="font-size:12px;color:#475467;text-align:center;margin:4px 0 0">${esc(v.caption)}</p>` : ''}
  </div>`,
    )
    .join('\n')}`
      : ''
  }

  ${
    lecture.keyTerms.length > 0
      ? `<h2>6. Key Terms</h2><div class="terms">${lecture.keyTerms.map((t) => `<span>${esc(t)}</span>`).join('')}</div>`
      : ''
  }

  <h2>7. Flashcards</h2>
  ${cards
    .map(
      (c, i) => `<div class="card">
    <div><span class="badge">${formatTimestamp(c.timestampSec)}</span><span class="badge">${esc(c.topic)}</span><strong>Q${i + 1}:</strong> ${renderMathToHtmlString(c.question)}</div>
    <p style="margin:8px 0 4px"><strong>Answer:</strong> ${renderMathToHtmlString(c.answer)}</p>
    ${c.misconception ? `<div class="tip"><strong>Common mistake:</strong> ${renderMathToHtmlString(c.misconception)}</div>` : ''}
    ${c.rewrittenHint ? `<div style="font-size:12px;color:#0F4C5C;margin-top:4px"><strong>Memory hook:</strong> ${renderMathToHtmlString(c.rewrittenHint)}</div>` : ''}
  </div>`,
    )
    .join('\n')}
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${lecture.title.replace(/[^a-z0-9]+/gi, '_').slice(0, 48) || 'studyflow'}_math_study_pack.html`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Exports full Markdown containing theory chapters, LaTeX math, mind map hierarchy, key terms & flashcards. */
export function exportFullStudyPackMarkdown(lecture: Lecture, cards: Flashcard[]): string {
  const formulas = collectEquations(lecture, cards);
  const lines = [
    `# ${lecture.title}`,
    '',
    '## 1. Summary',
    lecture.summary || '',
    '',
  ];
  if (lecture.segments.length > 0) {
    lines.push('## 2. Theory Notes & Chapters', '');
    lecture.segments.forEach((s) => {
      lines.push(`### [${formatTimestamp(s.startSec)} – ${formatTimestamp(s.endSec)}] ${s.title}`);
      if (s.summary) lines.push(`*${s.summary}*`);
      lines.push('', s.text || '', '');
    });
  }
  if (formulas.length > 0) {
    lines.push('## 3. Key Formulas & Equations', '');
    formulas.forEach((f) => lines.push(`$$\n${f}\n$$`, ''));
  }
  const nodes = lecture.mindMap?.nodes || [];
  if (nodes.length > 0) {
    lines.push('## 4. Mind Map Outline', '');
    nodes.forEach((n) => {
      const indent = '  '.repeat(n.level);
      lines.push(`${indent}- **${n.label}**${n.theory ? `: ${n.theory}` : ''}`);
      if (n.formula) lines.push(`${indent}  - Formula: $${n.formula}$`);
      if (n.keyPoint) lines.push(`${indent}  - *Exam tip:* ${n.keyPoint}`);
    });
    lines.push('');
  }
  if (lecture.keyTerms.length > 0) {
    lines.push('## 5. Key Terms', ...lecture.keyTerms.map((t) => `- ${t}`), '');
  }
  lines.push('## 6. Flashcards', '');
  cards.forEach((c, idx) => {
    lines.push(
      `### ${idx + 1}. ${c.topic} (${formatTimestamp(c.timestampSec)})`,
      `**Q:** ${c.question}`,
      `**A:** ${c.answer}`,
      c.misconception ? `*Watch out:* ${c.misconception}` : '',
      c.rewrittenHint ? `*Memory hook:* ${c.rewrittenHint}` : '',
      '',
    );
  });
  return lines.join('\n');
}

/** Legacy flashcards-only PDF download option */
export function downloadCheatSheetPDF(lecture: Lecture, cards: Flashcard[]): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const margin = 44;
  const maxWidth = doc.internal.pageSize.getWidth() - margin * 2;
  let y = 52;

  const ensureSpace = (needed = 40) => {
    if (y + needed > doc.internal.pageSize.getHeight() - 48) {
      doc.addPage();
      y = 52;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  const titleLines = doc.splitTextToSize(lecture.title, maxWidth);
  doc.text(titleLines, margin, y);
  y += titleLines.length * 22 + 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(100, 110, 125);
  doc.text(`StudyFlow Flashcards · ${cards.length} cards · ${lecture.language.toUpperCase()}`, margin, y);
  y += 22;

  cards.forEach((c, idx) => {
    ensureSpace(72);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(16, 24, 40);
    const qLines = doc.splitTextToSize(
      `${idx + 1}. [${formatTimestamp(c.timestampSec)}] ${latexToReadableText(c.question)}`,
      maxWidth,
    );
    doc.text(qLines, margin, y);
    y += qLines.length * 13 + 3;

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(55, 65, 81);
    const aLines = doc.splitTextToSize(`Answer: ${latexToReadableText(c.answer)}`, maxWidth - 12);
    doc.text(aLines, margin + 12, y);
    y += aLines.length * 13 + 10;
  });

  const safeName = lecture.title.replace(/[^a-z0-9]+/gi, '_').slice(0, 48) || 'studyflow_flashcards';
  doc.save(`${safeName}_flashcards.pdf`);
}
