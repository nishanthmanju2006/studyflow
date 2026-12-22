import React, { useMemo } from 'react';
import katex from 'katex';

interface Segment {
  type: 'text' | 'inline-math' | 'display-math';
  value: string;
}

/**
 * Splits text into plain text, inline math ($...$ or \(...\)), and display math ($$...$$ or \[...\]).
 * Avoids false positives on currency amounts like "$5 and $10".
 */
function parseMathSegments(input: string): Segment[] {
  const source = String(input || '');
  if (!source) return [];

  const segments: Segment[] = [];
  // Matches $$...$$, \[...\], \(...\), or conservative single $...$ (must not start/end with space and cannot be purely digits)
  const regex = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?!\s)(?:\\.|[^$\n\\])+?(?<!\s)\$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(source)) !== null) {
    const token = match[0];
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: source.slice(lastIndex, match.index) });
    }

    if (token.startsWith('$$') && token.endsWith('$$')) {
      segments.push({ type: 'display-math', value: token.slice(2, -2).trim() });
    } else if (token.startsWith('\\[') && token.endsWith('\\]')) {
      segments.push({ type: 'display-math', value: token.slice(2, -2).trim() });
    } else if (token.startsWith('\\(') && token.endsWith('\\)')) {
      segments.push({ type: 'inline-math', value: token.slice(2, -2).trim() });
    } else if (token.startsWith('$') && token.endsWith('$')) {
      const inner = token.slice(1, -1).trim();
      // Skip currency like "$100" or "$20.50"
      if (/^\d+(?:[.,]\d+)?(?:\s*(?:to|or|and|-)\s*\$?\d+(?:[.,]\d+)?)?$/i.test(inner)) {
        segments.push({ type: 'text', value: token });
      } else {
        segments.push({ type: 'inline-math', value: inner });
      }
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < source.length) {
    segments.push({ type: 'text', value: source.slice(lastIndex) });
  }
  return segments;
}

function renderInlineEmphasis(text: string, keyPrefix: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={`${keyPrefix}_b_${idx}`} className="font-semibold text-inherit">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={`${keyPrefix}_c_${idx}`}
          className="px-1 py-0.5 rounded bg-[#F2F4F7] text-[#0F4C5C] font-mono text-[0.88em]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={`${keyPrefix}_t_${idx}`}>{part}</React.Fragment>;
  });
}

function safeKatexHtml(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
      output: 'html',
    });
  } catch {
    return '';
  }
}

export function MathText({
  text,
  className = '',
  inline = false,
}: {
  text: string;
  className?: string;
  inline?: boolean;
}) {
  const segments = useMemo(() => parseMathSegments(text), [text]);
  const Wrapper = inline ? 'span' : 'div';

  return (
    <Wrapper className={className}>
      {segments.map((seg, i) => {
        if (seg.type === 'text') {
          return <React.Fragment key={i}>{renderInlineEmphasis(seg.value, `s${i}`)}</React.Fragment>;
        }
        const html = safeKatexHtml(seg.value, seg.type === 'display-math');
        if (!html) {
          return (
            <code key={i} className="font-mono text-[0.92em] text-[#0F4C5C]">
              {seg.value}
            </code>
          );
        }
        if (seg.type === 'display-math') {
          return (
            <div
              key={i}
              className="math-display-scroll my-2 px-3 py-2 rounded-lg bg-[#F2F7F8] border border-[#DCE9EC] overflow-x-auto text-center"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        return (
          <span
            key={i}
            className="math-inline px-0.5"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </Wrapper>
  );
}

/** Standalone formula block rendered strictly in KaTeX display mode. */
export function MathFormulaBlock({
  latex,
  className = '',
}: {
  latex: string;
  className?: string;
}) {
  const cleaned = String(latex || '')
    .trim()
    .replace(/^\$\$|\$\$$/g, '')
    .replace(/^\\\[|\\\]$/g, '')
    .replace(/^\$|\$$/g, '')
    .trim();

  const html = useMemo(() => safeKatexHtml(cleaned, true), [cleaned]);
  if (!cleaned) return null;

  return (
    <div
      className={`math-display-scroll px-4 py-2.5 rounded-lg bg-[#F2F7F8] border border-[#CFE3E7] overflow-x-auto text-center text-[#0F4C5C] ${className}`}
    >
      {html ? (
        <div dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <code className="font-mono text-sm">{cleaned}</code>
      )}
    </div>
  );
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Renders text + LaTeX math into safe HTML string with embedded KaTeX markup (for printable Study Packs). */
export function renderMathToHtmlString(input: string): string {
  const segments = parseMathSegments(input);
  return segments
    .map((seg) => {
      if (seg.type === 'text') {
        return escapeHtml(seg.value)
          .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
          .replace(/`([^`\n]+)`/g, '<code>$1</code>')
          .replace(/\n/g, '<br/>');
      }
      const html = safeKatexHtml(seg.value, seg.type === 'display-math');
      if (!html) return `<code>${escapeHtml(seg.value)}</code>`;
      return seg.type === 'display-math'
        ? `<div class="math-block">${html}</div>`
        : `<span class="math-inline">${html}</span>`;
    })
    .join('');
}

/** Extracts unique LaTeX equations from lecture notes, cards, and mind map nodes. */
export function extractLatexFormulas(texts: string[]): string[] {
  const seen = new Set<string>();
  const formulas: string[] = [];
  for (const t of texts) {
    const segs = parseMathSegments(t);
    for (const s of segs) {
      if (s.type === 'text') continue;
      const clean = s.value.trim();
      // Keep meaningful formulas (equations, operators, symbols, fractions, etc.)
      if (clean.length >= 3 && (s.type === 'display-math' || /[=^_\\+\-*/∫∑∏√≤≥≈≠±]/.test(clean))) {
        if (!seen.has(clean)) {
          seen.add(clean);
          formulas.push(clean);
        }
      }
    }
  }
  return formulas.slice(0, 24);
}

/** Converts LaTeX expressions into clean readable Unicode plain text for basic PDF fonts (jsPDF fallback). */
export function latexToReadableText(input: string): string {
  return String(input || '')
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, m: string) => ` [ ${cleanLatexSymbols(m)} ] `)
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => ` [ ${cleanLatexSymbols(m)} ] `)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, m: string) => cleanLatexSymbols(m))
    .replace(/\$(?!\s)((?:\\.|[^$\n\\])+?)(?<!\s)\$/g, (_, m: string) => {
      if (/^\d+(?:[.,]\d+)?$/.test(m.trim())) return `$${m}`;
      return cleanLatexSymbols(m);
    });
}

function cleanLatexSymbols(raw: string): string {
  return raw
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)')
    .replace(/\\sqrt\{([^{}]+)\}/g, 'sqrt($1)')
    .replace(/\\sum/g, 'SUM')
    .replace(/\\int/g, 'INTEGRAL')
    .replace(/\\prod/g, 'PROD')
    .replace(/\\infty/g, 'infinity')
    .replace(/\\partial/g, 'd')
    .replace(/\\nabla/g, 'grad')
    .replace(/\\cdot/g, '·')
    .replace(/\\times/g, '×')
    .replace(/\\div/g, '÷')
    .replace(/\\pm/g, '±')
    .replace(/\\leq|\\le/g, '<=')
    .replace(/\\geq|\\ge/g, '>=')
    .replace(/\\neq|\\ne/g, '!=')
    .replace(/\\approx/g, '~=')
    .replace(/\\rightarrow|\\to/g, '->')
    .replace(/\\Rightarrow/g, '=>')
    .replace(/\\leftrightarrow/g, '<->')
    .replace(/\\alpha/g, 'alpha')
    .replace(/\\beta/g, 'beta')
    .replace(/\\gamma/g, 'gamma')
    .replace(/\\delta/g, 'delta')
    .replace(/\\Delta/g, 'Delta')
    .replace(/\\theta/g, 'theta')
    .replace(/\\lambda/g, 'lambda')
    .replace(/\\mu/g, 'mu')
    .replace(/\\sigma/g, 'sigma')
    .replace(/\\Sigma/g, 'Sigma')
    .replace(/\\pi/g, 'pi')
    .replace(/\\omega/g, 'omega')
    .replace(/\\Omega/g, 'Omega')
    .replace(/\\epsilon|\\varepsilon/g, 'epsilon')
    .replace(/\\in/g, ' in ')
    .replace(/\\forall/g, 'for all ')
    .replace(/\\exists/g, 'exists ')
    .replace(/\\mathbf\{([^{}]+)\}/g, '$1')
    .replace(/\\mathrm\{([^{}]+)\}/g, '$1')
    .replace(/\\text\{([^{}]+)\}/g, '$1')
    .replace(/\\left|\\right/g, '')
    .replace(/\\,/g, ' ')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
