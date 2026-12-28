import { Injectable } from '@angular/core';
import katex from 'katex';
import { Marked, Renderer } from 'marked';

/**
 * Statements are Markdown with LaTeX between $...$ (inline) and $$...$$
 * (display), per spec Section 5.2. marked renders Markdown and footnotes;
 * math extensions pass complete formulas to KaTeX before Markdown parsing.
 */

/** Allow padding inside delimiters; exclude currency such as "$5 and $6". */
const INLINE_MATH = /^\$(?!\$)((?:\\.|[^$\\\n])+?)\$(?![\d$])/;

/** $$...$$ on its own lines, or inline when a statement uses a one-liner. */
const BLOCK_MATH = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/;

@Injectable({ providedIn: 'root' })
export class MarkdownService {
  private readonly marked: Marked;
  private footnotes: string[] = [];
  private renderId = 0;

  constructor() {
    const renderer = new Renderer();

    // Let marked handle code itself. Escaping the entire source before lexing
    // also escapes comparisons in math and hides code-looking text inside it.
    renderer.html = ({ text }) => escapeHtml(text);
    renderer.heading = function ({ depth, text, tokens }) {
      const id = /^notes?$/i.test(text.trim()) ? ' id="notes"' : '';
      return `<h${depth}${id}>${this.parser.parseInline(tokens)}</h${depth}>\n`;
    };
    const defaultLink = renderer.link;
    renderer.link = function (token) {
      return safeUrl(token.href) ? defaultLink.call(this, token) : this.parser.parseInline(token.tokens);
    };
    const defaultImage = renderer.image;
    renderer.image = function (token) {
      return safeUrl(token.href) ? defaultImage.call(this, token) : escapeHtml(token.text);
    };

    this.marked = new Marked({
      gfm: true,
      breaks: false,
      renderer,
      extensions: [
        {
          name: 'inlineDisplayMath',
          level: 'inline',
          start: (src: string) => src.indexOf('$$'),
          tokenizer: (src: string) => {
            const match = /^\$\$([\s\S]+?)\$\$/.exec(src);
            if (!match) return undefined;
            return { type: 'inlineDisplayMath', raw: match[0], text: match[1].trim() };
          },
          renderer: (token) => renderMath(token['text'], true),
        },
        {
          name: 'displayMath',
          level: 'block',
          start: (src: string) => src.indexOf('$$'),
          tokenizer: (src: string) => {
            const match = BLOCK_MATH.exec(src);
            if (!match) return undefined;
            return { type: 'displayMath', raw: match[0], text: match[1].trim() };
          },
          renderer: (token) => renderMath(token['text'], true),
        },
        {
          name: 'footnote',
          level: 'inline',
          start: (src: string) => src.indexOf('\\footnote{'),
          tokenizer: (src: string) => {
            const match = readFootnote(src);
            if (!match) return undefined;
            return { type: 'footnote', raw: match.raw, text: match.body };
          },
          renderer: (token) => {
            const number = this.footnotes.push(token['text']);
            const id = `statement-${this.renderId}`;
            return `<sup id="${id}-ref-${number}"><a href="#${id}-note-${number}" role="doc-noteref" aria-label="Footnote ${number}">${number}</a></sup>`;
          },
        },
        {
          name: 'inlineMath',
          level: 'inline',
          start: (src: string) => src.indexOf('$'),
          tokenizer: (src: string) => {
            const match = INLINE_MATH.exec(src);
            if (!match || !match[1].trim()) return undefined;
            return { type: 'inlineMath', raw: match[0], text: match[1].trim() };
          },
          renderer: (token) => renderMath(token['text'], false),
        },
      ],
    });
  }

  /** Render source tokens before escaping HTML, keeping math and code separate. */
  render(markdown: string): string {
    this.footnotes = [];
    this.renderId++;
    const html = this.marked.parse(markdown, { async: false }) as string;
    if (!this.footnotes.length) return html;

    const notes: string[] = [];
    // A footnote can itself contain Markdown, math, or another footnote.
    for (let index = 0; index < this.footnotes.length; index++) {
      const body = this.marked.parse(this.footnotes[index], { async: false }) as string;
      const id = `statement-${this.renderId}`;
      notes.push(`<li id="${id}-note-${index + 1}">${body}<a href="#${id}-ref-${index + 1}" role="doc-backlink" aria-label="Back to reference ${index + 1}">↩</a></li>`);
    }
    return `${html}<section class="footnotes" role="doc-endnotes" aria-label="Footnotes"><hr><ol>${notes.join('')}</ol></section>`;
  }
}

/** Balanced braces matter: footnotes often contain TeX groups and escaped sets. */
function readFootnote(source: string): { raw: string; body: string } | undefined {
  const prefix = '\\footnote{';
  if (!source.startsWith(prefix)) return undefined;
  let depth = 1;
  for (let index = prefix.length; index < source.length; index++) {
    const character = source[index];
    if (character === '\\') {
      index++; // An escaped brace does not open or close a group.
    } else if (character === '{') {
      depth++;
    } else if (character === '}' && --depth === 0) {
      return { raw: source.slice(0, index + 1), body: source.slice(prefix.length, index) };
    }
  }
  return undefined;
}

function safeUrl(url: string): boolean {
  // Relative URLs and common web protocols only; HTML is trusted by Statement.
  const normalized = url
    .replace(/&#(x[\da-f]+|\d+);?/gi, (_match, code: string) => {
      const value = code[0].toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : parseInt(code, 10);
      return value <= 0x10ffff ? String.fromCodePoint(value) : '\uFFFD';
    })
    .replace(/&colon;/gi, ':')
    .replace(/&(?:tab|newline);/gi, '')
    .replace(/[\s\u0000-\u001f\u007f]/g, '');
  return !normalized.includes(':') || /^(https?:|mailto:)/i.test(normalized);
}

function renderMath(source: string, displayMode: boolean): string {
  try {
    // Older Polygon imports converted prose macros even inside math. Keep
    // those existing packages readable while new imports preserve the TeX.
    const math = source
      .replace(/\*\*([^*\n]+)\*\*/g, '\\textbf{$1}')
      .replace(/`([^`\n]+)`/g, '\\texttt{$1}');
    const html = katex.renderToString(math, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
      output: 'html',
    });
    // The Statement component applies these trusted layout declarations through
    // CSSOM after rendering, without inserting CSP-blocked style attributes.
    return html.replace(/\sstyle="([^"]*)"/g, ' data-cj-math-style="$1"');
  } catch {
    // Never let a malformed formula blank out the whole statement.
    return `<code>${escapeHtml(source)}</code>`;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
