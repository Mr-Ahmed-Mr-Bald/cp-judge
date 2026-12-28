import { MarkdownService } from './markdown.service';

describe('MarkdownService', () => {
  let service: MarkdownService;

  beforeEach(() => {
    service = new MarkdownService();
  });

  it('defers only KaTeX styles for CSP-safe property application', () => {
    const html = service.render(String.raw`$\frac{a}{b}$ <span style="color:red">raw</span>`);
    expect(html).toContain('data-cj-math-style=');
    expect(html).not.toMatch(/\sstyle="/);
    expect(html).toContain('&lt;span');
    expect(html).not.toContain('katex-error');
  });

  it('renders padded inline math used by the binary operation statement', () => {
    const html = service.render(String.raw`Choose $ \lfloor \log_2 x \rfloor \;\le\; \lfloor \log_2 n \rfloor,$ now.`);
    expect(html).toContain('katex');
    expect(html).not.toContain('katex-error');
    expect(html).not.toContain('$');
    expect(html).not.toContain('\\lfloor');
    expect(html).toContain('now.');
  });

  it('renders display math with trailing Markdown line-break spaces', () => {
    const html = service.render(String.raw`Definition:
$$
f(n) = \left(1 - \frac{1}{p_1}\right) \cdots \left(1 - \frac{1}{p_k}\right),
$$  

After.`);
    expect(html).toContain('katex-display');
    expect(html).not.toContain('katex-error');
    expect(html).not.toContain('$');
    expect(html).not.toContain('\\frac');
    expect(html).toContain('After.');
  });

  it('renders one-line display math embedded in prose', () => {
    const html = service.render(String.raw`Use $$ f(n) = \frac{1}{n} $$ here.`);
    expect(html).toContain('katex-display');
    expect(html).not.toContain('$');
    expect(html).not.toContain('katex-error');
  });

  it('renders comparisons and escaped sets in display math', () => {
    const html = service.render(String.raw`$$
p_i = |\{ j : 1 \le j < i,\ s_j = s_i \}|.
$$`);
    expect(html).toContain('katex-display');
    expect(html).not.toContain('katex-error');
    expect(html).not.toContain('&amp;lt;');
  });

  it('keeps imported string literals inside math visible', () => {
    const html = service.render('$$\ns = `abacaba`,\n$$');
    expect(html).toContain('abacaba');
    expect(html).not.toContain('CJCODE');
    expect(html).not.toContain('<code>');
    expect(html).not.toContain('katex-error');
  });

  it('renders legacy imported bold names and complete set delimiters in math', () => {
    const html = service.render(String.raw`$$
\sum_{1 \le l \le r \le n} **MEX**(\{p_l, p_r\}).
$$`);
    expect(html).toContain('MEX');
    expect(html).not.toContain('**');
    expect(html).not.toContain('katex-error');
    expect(html).toContain('}');
  });

  it('renders numbered footnotes with Markdown, math, nested groups, and backlinks', () => {
    const html = service.render(String.raw`MEX\footnote{The **MEX** of $\{2, 0, 1, 5\}$ is $\textbf{MEX}(\{2,0,1,5\}) = 3$.} after.`);
    expect(html).toContain('role="doc-noteref"');
    expect(html).toContain('role="doc-endnotes"');
    expect(html).toContain('role="doc-backlink"');
    expect(html).toContain('<strong>MEX</strong>');
    expect(html).toContain('katex');
    expect(html).toContain(' after.');
    expect(html).not.toContain('\\footnote');
    expect(html).not.toContain('katex-error');
  });

  it('handles escaped unmatched braces in footnotes and resets notes each render', () => {
    const first = service.render(String.raw`A\footnote{Literal \{ and $x_{i+1}$.} B\footnote{Second.}`);
    expect(first).toContain('Footnote 2');
    expect(first).toContain('Second.');
    expect(first).not.toContain('\\footnote');
    const second = service.render('No footnotes.');
    expect(second).not.toContain('doc-endnotes');
    const third = service.render(String.raw`C\footnote{Fresh.}`);
    expect(third).toContain('Footnote 1');
    expect(third).not.toContain('Footnote 2');
  });

  it('leaves formulas and footnotes inside code as literal text', () => {
    const html = service.render('`$x$`\n\n```text\n$y$ <tag> \\footnote{literal}\n```\n\n    $z$');
    expect(html).toContain('<code>$x$</code>');
    expect(html).toContain('$y$ &lt;tag&gt; \\footnote{literal}');
    expect(html).toContain('<pre><code>$z$');
    expect(html).not.toContain('katex');
    expect(html).not.toContain('doc-endnotes');
  });

  it('keeps Markdown, inline math, and ordinary currency working together', () => {
    const html = service.render('**Bold**, $x_i < 3$, $5 and $6, and `<b>&`');
    expect(html).toContain('<strong>Bold</strong>');
    expect(html).toContain('katex');
    expect(html).not.toContain('katex-error');
    expect(html).toContain('$5 and $6');
    expect(html).toContain('<code>&lt;b&gt;&amp;</code>');
  });

  it('escapes raw HTML and rejects script URLs including inside footnotes', () => {
    const html = service.render(String.raw`<img src=x onerror=alert(1)>

[bad](javascript:alert) ![bad](data:text/html,test)
[encoded](javascript&#58;alert) [controls](java&#9;script&colon;alert)

Text\footnote{<script>alert(1)</script> [bad](javascript:alert) $\href{javascript:alert}{x}$}`);
    expect(html).toContain('&lt;img');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('src="data:');
    expect(html).not.toContain('href="javascript&#58;');
    expect(html).not.toContain('href="java&#9;');
  });

  it('shows malformed math and incomplete footnotes without losing surrounding text', () => {
    const html = service.render(String.raw`Before $\frac{$ after. Broken\footnote{unfinished`);
    expect(html).toContain('Before');
    expect(html).toContain('katex-error');
    expect(html).toContain('after.');
    expect(html).toContain('unfinished');
  });
});
