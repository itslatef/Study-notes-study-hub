/**
 * Offline Editorial Markdown Compiler & Academic Note Templates.
 * - Zero external dependencies, 100% offline PWA capable
 * - Strictly XSS-safe: escapes all HTML before Markdown transforms and validates link URLs
 * - Compiles Markdown into a self-contained, print/PDF-ready styled HTML document
 */
import { escapeHtml, escapeAttr, isSafeHttpUrl } from './security.js';

export const NOTE_TEMPLATES = Object.freeze([
  {
    id: 'blank',
    label: 'Blank Study Note',
    markdown: '# New Study Note\n\n## Key Concepts\n\n- \n\n## Summary\n\n',
  },
  {
    id: 'cornell',
    label: 'Cornell Lecture Notes',
    markdown:
      '# Lecture Title\n\n' +
      '> [!NOTE]\n' +
      '> **Course:** Subject Name | **Date:** Today | **Topic:** Chapter Overview\n\n' +
      '## Cue Questions\n\n' +
      '- What is the core intuition behind this theorem?\n' +
      '- Which edge cases appear on exams?\n\n' +
      '## Detailed Notes\n\n' +
      '### 1. Definition\n\n' +
      'Write formal definitions, derivations, and examples here.\n\n' +
      '$$\nf(x) = \\lim_{n \\to \\infty} a_n\n$$\n\n' +
      '## Revision Checklist\n\n' +
      '- [ ] Review definitions and axioms\n' +
      '- [ ] Solve exercise sheet independently\n' +
      '- [ ] Summarize key takeaways from memory\n',
  },
  {
    id: 'formulas',
    label: 'Exam Formula Sheet',
    markdown:
      '# Exam Formula Sheet\n\n' +
      '## Core Identities\n\n' +
      '| Concept | Formula / Rule | Condition |\n' +
      '| --- | --- | --- |\n' +
      '| Geometric Series | `sum(q^k) = 1 / (1 - q)` | `|q| < 1` |\n' +
      '| Convergence Test | `lim |a_{n+1} / a_n| < 1` | Ratio Test |\n\n' +
      '> [!IMPORTANT]\n' +
      '> Always verify hypotheses (continuity, monotonicity, bounds) before applying a criterion.\n\n' +
      '## Common Pitfalls\n\n' +
      '> [!WARNING]\n' +
      '> Check boundary points and index start values (`k = 0` vs `k = 1`).\n',
  },
  {
    id: 'study-plan',
    label: 'Weekly Study Plan',
    markdown:
      '# Weekly Study Schedule\n\n' +
      '## Objectives\n\n' +
      '- [ ] Complete lecture review & notes\n' +
      '- [ ] Watch recorded explanation episodes\n' +
      '- [ ] Complete problem set & verify solutions\n\n' +
      '## Session Breakdown\n\n' +
      '| Day | Subject | Focus Block | Status |\n' +
      '| --- | --- | --- | --- |\n' +
      '| Monday | Mathematics | Proofs & Series | Pending |\n' +
      '| Wednesday | Systems | Architecture & Lab | Pending |\n' +
      '| Friday | Databases | Query Optimization | Pending |\n',
  },
]);

/**
 * Extract the primary heading from Markdown source.
 * @param {string} markdown
 * @returns {string}
 */
export function extractMarkdownTitle(markdown) {
  const lines = String(markdown || '').split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*#{1,3}\s+(.+?)\s*#*$/);
    if (m && m[1].trim()) {
      return m[1].replace(/[*_`~[\]]/g, '').trim().slice(0, 200);
    }
  }
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed) return trimmed.replace(/[*_`~#>[\]]/g, '').trim().slice(0, 120) || 'Untitled Note';
  }
  return 'Untitled Note';
}

function formatInline(rawText) {
  let s = escapeHtml(rawText);

  // Inline code spans (protect contents from further inline formatting)
  const codeTokens = [];
  s = s.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code>${code}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // Inline math ($...$) rendered with clean serif math typography
  const mathTokens = [];
  s = s.replace(/\$([^$\n]+?)\$/g, (_, expr) => {
    const idx = mathTokens.length;
    mathTokens.push(`<span class="math-inline">${formatMathSymbols(expr)}</span>`);
    return `\u0000MATH${idx}\u0000`;
  });

  // Safe links [label](url)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const decoded = url.replace(/&amp;/g, '&');
    if (!isSafeHttpUrl(decoded)) return label;
    return `<a href="${escapeAttr(decoded)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  // Bold, Italic, Strikethrough, Highlight
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  s = s.replace(/(^|\s)_([^_]+)_(?=\s|[.,;:!?)]|$)/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  s = s.replace(/==([^=]+)==/g, '<mark>$1</mark>');

  s = s.replace(/\u0000MATH(\d+)\u0000/g, (_, idx) => mathTokens[Number(idx)] || '');
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeTokens[Number(idx)] || '');
  return s;
}

/**
 * Lightweight offline LaTeX-like symbol pretty-printer for clean typographic math display.
 */
function formatMathSymbols(escapedExpr) {
  return escapedExpr
    .replace(/\\infty\b/g, '∞')
    .replace(/\\to\b|\\rightarrow\b/g, '→')
    .replace(/\\Rightarrow\b/g, '⇒')
    .replace(/\\Leftrightarrow\b/g, '⇔')
    .replace(/\\le\b|\\leq\b/g, '≤')
    .replace(/\\ge\b|\\geq\b/g, '≥')
    .replace(/\\neq\b|\\ne\b/g, '≠')
    .replace(/\\approx\b/g, '≈')
    .replace(/\\pm\b/g, '±')
    .replace(/\\cdot\b/g, '·')
    .replace(/\\times\b/g, '×')
    .replace(/\\sum\b/g, '∑')
    .replace(/\\prod\b/g, '∏')
    .replace(/\\int\b/g, '∫')
    .replace(/\\partial\b/g, '∂')
    .replace(/\\nabla\b/g, '∇')
    .replace(/\\forall\b/g, '∀')
    .replace(/\\exists\b/g, '∃')
    .replace(/\\in\b/g, '∈')
    .replace(/\\notin\b/g, '∉')
    .replace(/\\subset\b/g, '⊂')
    .replace(/\\subseteq\b/g, '⊆')
    .replace(/\\cup\b/g, '∪')
    .replace(/\\cap\b/g, '∩')
    .replace(/\\alpha\b/g, 'α')
    .replace(/\\beta\b/g, 'β')
    .replace(/\\gamma\b/g, 'γ')
    .replace(/\\delta\b/g, 'δ')
    .replace(/\\Delta\b/g, 'Δ')
    .replace(/\\epsilon\b|\\varepsilon\b/g, 'ε')
    .replace(/\\lambda\b/g, 'λ')
    .replace(/\\mu\b/g, 'μ')
    .replace(/\\pi\b/g, 'π')
    .replace(/\\sigma\b/g, 'σ')
    .replace(/\\theta\b/g, 'θ')
    .replace(/\\omega\b/g, 'ω')
    .replace(/\\Omega\b/g, 'Ω')
    .replace(/\\lim\b/g, 'lim')
    .replace(/\\sqrt\{([^}]+)\}/g, '√($1)')
    .replace(/\^\{([^}]+)\}/g, '<sup>$1</sup>')
    .replace(/_\{([^}]+)\}/g, '<sub>$1</sub>');
}

function isTableSeparator(line) {
  return /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);
}

function parseTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

/**
 * Compile Markdown source to safe HTML body markup (no outer `<html>` shell).
 * @param {string} markdown
 * @returns {string}
 */
export function renderMarkdownBody(markdown) {
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block ```lang
    const fenceMatch = line.match(/^\s*```([\w+-]*)\s*$/);
    if (fenceMatch) {
      const lang = escapeHtml(fenceMatch[1] || '');
      const codeLines = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      html.push(
        `<div class="code-block">${lang ? `<div class="code-block__lang">${lang}</div>` : ''}<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre></div>`
      );
      continue;
    }

    // Display math block $$ ... $$
    if (/^\s*\$\$\s*$/.test(line)) {
      const mathLines = [];
      i++;
      while (i < lines.length && !/^\s*\$\$\s*$/.test(lines[i])) {
        mathLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      html.push(`<div class="math-block">${formatMathSymbols(escapeHtml(mathLines.join('\n')))}</div>`);
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      html.push('<hr />');
      i++;
      continue;
    }

    // Headings (# to ######)
    const headingMatch = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      html.push(`<h${level}>${formatInline(headingMatch[2])}</h${level}>`);
      i++;
      continue;
    }

    // Blockquote & GitHub-style Callouts (> [!NOTE], > [!TIP], > [!IMPORTANT], > [!WARNING])
    if (/^\s*>/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      const calloutMatch = quoteLines[0]?.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING)\]\s*$/i);
      if (calloutMatch) {
        const kind = calloutMatch[1].toLowerCase();
        const body = quoteLines.slice(1).map((l) => formatInline(l)).join('<br />');
        html.push(
          `<aside class="callout callout--${kind}"><div class="callout__label">${escapeHtml(calloutMatch[1].toUpperCase())}</div><div class="callout__body">${body}</div></aside>`
        );
      } else {
        html.push(`<blockquote>${quoteLines.map((l) => formatInline(l)).join('<br />')}</blockquote>`);
      }
      continue;
    }

    // Markdown Table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = parseTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${formatInline(h)}</th>`).join('')}</tr></thead>`;
      const tbody = `<tbody>${rows.map((r) => `<tr>${headers.map((_, idx) => `<td>${formatInline(r[idx] || '')}</td>`).join('')}</tr>`).join('')}</tbody>`;
      html.push(`<div class="table-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }

    // Unordered or checklist items
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      let isChecklist = false;
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*[-*+]\s+/, '');
        const checkMatch = content.match(/^\[( |x|X)\]\s*(.*)$/);
        if (checkMatch) {
          isChecklist = true;
          const checked = checkMatch[1].toLowerCase() === 'x';
          items.push(
            `<li class="task-item ${checked ? 'is-done' : ''}"><span class="task-box" aria-hidden="true">${checked ? '✓' : ''}</span><span>${formatInline(checkMatch[2])}</span></li>`
          );
        } else {
          items.push(`<li>${formatInline(content)}</li>`);
        }
        i++;
      }
      html.push(`<ul${isChecklist ? ' class="task-list"' : ''}>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*\d+\.\s+/, '');
        items.push(`<li>${formatInline(content)}</li>`);
        i++;
      }
      html.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (coalesce consecutive plain lines)
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(#{1,6}\s|>|```|\$\$|[-*+]\s|\d+\.\s|---+\s*$|\*\*\*+\s*$)/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    html.push(`<p>${paraLines.map((l) => formatInline(l)).join('<br />')}</p>`);
  }

  return html.join('\n');
}

const EDITORIAL_NOTE_CSS = `
:root {
  --bg: #f8f7f3;
  --surface: #ffffff;
  --ink: #16181d;
  --muted: #5c6270;
  --border: rgba(22, 24, 29, 0.11);
  --accent: #9b742e;
  --accent-soft: rgba(155, 116, 46, 0.1);
  --code-bg: #f0eee8;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0f1116;
    --surface: #151820;
    --ink: #eceef2;
    --muted: #939aa8;
    --border: rgba(255, 255, 255, 0.1);
    --accent: #d2ae6d;
    --accent-soft: rgba(210, 174, 109, 0.12);
    --code-bg: #1b1f29;
  }
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--bg);
  color: var(--ink);
  font-family: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  font-size: 16px;
  line-height: 1.7;
  -webkit-font-smoothing: antialiased;
}
article.folio-doc {
  max-width: 780px;
  margin: 0 auto;
  padding: 48px 32px 84px;
}
h1, h2, h3, h4 {
  letter-spacing: -0.025em;
  line-height: 1.25;
  color: var(--ink);
  margin: 1.6em 0 0.6em;
}
h1 { font-size: 2.05rem; font-weight: 750; margin-top: 0; padding-bottom: 14px; border-bottom: 1px solid var(--border); }
h2 { font-size: 1.4rem; font-weight: 700; }
h3 { font-size: 1.12rem; font-weight: 650; }
p { margin: 0 0 1em; }
a { color: var(--accent); text-decoration: underline; text-underline-offset: 3px; }
hr { border: none; border-top: 1px solid var(--border); margin: 28px 0; }
ul, ol { margin: 0 0 1.1em; padding-left: 1.5em; }
li { margin-bottom: 0.35em; }
.task-list { list-style: none; padding-left: 0; }
.task-item { display: flex; align-items: flex-start; gap: 10px; }
.task-box {
  width: 18px; height: 18px; margin-top: 4px; border-radius: 5px;
  border: 1.5px solid var(--border); display: inline-flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 700; flex-shrink: 0;
}
.task-item.is-done { color: var(--muted); text-decoration: line-through; }
.task-item.is-done .task-box { background: var(--accent); border-color: var(--accent); color: #fff; }
blockquote {
  margin: 1.2em 0; padding: 10px 18px; border-left: 3px solid var(--accent);
  background: var(--accent-soft); border-radius: 0 8px 8px 0; color: var(--ink);
}
.callout {
  margin: 1.25em 0; padding: 14px 18px; border-radius: 10px;
  border: 1px solid var(--border); border-left-width: 3px; background: var(--surface);
}
.callout__label { font-size: 11px; font-weight: 700; letter-spacing: 0.08em; margin-bottom: 5px; }
.callout--note { border-left-color: #527ab8; }
.callout--note .callout__label { color: #527ab8; }
.callout--tip { border-left-color: #4a8c6c; }
.callout--tip .callout__label { color: #4a8c6c; }
.callout--important { border-left-color: var(--accent); }
.callout--important .callout__label { color: var(--accent); }
.callout--warning { border-left-color: #c26a56; }
.callout--warning .callout__label { color: #c26a56; }
code {
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.88em; padding: 2px 6px; border-radius: 5px; background: var(--code-bg);
}
.code-block {
  margin: 1.2em 0; border-radius: 10px; border: 1px solid var(--border);
  background: var(--code-bg); overflow: hidden;
}
.code-block__lang {
  padding: 5px 14px; font-size: 11px; font-weight: 600; text-transform: uppercase;
  letter-spacing: 0.06em; color: var(--muted); border-bottom: 1px solid var(--border);
}
.code-block pre { margin: 0; padding: 14px 16px; overflow-x: auto; }
.code-block code { background: none; padding: 0; font-size: 0.87rem; line-height: 1.55; }
.math-inline { font-family: 'Cambria Math', 'STIX Two Math', Georgia, serif; font-style: italic; padding: 0 2px; }
.math-block {
  margin: 1.3em 0; padding: 16px 20px; text-align: center;
  font-family: 'Cambria Math', 'STIX Two Math', Georgia, serif; font-size: 1.18rem;
  background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow-x: auto;
}
.table-wrap { overflow-x: auto; margin: 1.25em 0; }
table { width: 100%; border-collapse: collapse; font-size: 0.94rem; background: var(--surface); border-radius: 10px; overflow: hidden; }
th, td { padding: 10px 14px; text-align: left; border-bottom: 1px solid var(--border); }
th { font-weight: 650; font-size: 0.82rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); background: var(--code-bg); }
mark { background: rgba(200, 164, 100, 0.35); color: inherit; padding: 1px 4px; border-radius: 4px; }
@media print {
  :root { --bg: #fff; --surface: #fff; --ink: #111; --muted: #444; --border: #ddd; --code-bg: #f5f5f5; }
  article.folio-doc { padding: 16px; max-width: none; }
}
`;

/**
 * Compile Markdown source into a complete, self-contained, styled HTML study document.
 * @param {string} markdown
 * @param {string} [title]
 * @returns {string}
 */
export function compileMarkdownToDocument(markdown, title = '') {
  const docTitle = title.trim() || extractMarkdownTitle(markdown);
  const bodyHtml = renderMarkdownBody(markdown);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(docTitle)}</title>
<style>${EDITORIAL_NOTE_CSS}</style>
</head>
<body>
<article class="folio-doc">
${bodyHtml}
</article>
</body>
</html>`;
}
