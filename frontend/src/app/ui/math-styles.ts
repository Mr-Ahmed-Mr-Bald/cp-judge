/**
 * MarkdownService marks only KaTeX-generated styles with this attribute.
 * Apply properties via CSSOM instead of parsing style attributes into live HTML.
 * This works with style-src-attr 'none'; raw statement HTML remains escaped.
 */
export function applyMathStyles(root: HTMLElement): void {
  for (const element of root.querySelectorAll<HTMLElement>('[data-cj-math-style]')) {
    const declarations = element.getAttribute('data-cj-math-style') ?? '';
    // KaTeX emits simple declarations (lengths, spacing, colors), with no
    // resource URLs or embedded semicolons. Its trust option stays disabled.
    for (const declaration of declarations.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon < 0) continue;
      element.style.setProperty(
        declaration.slice(0, colon).trim(),
        declaration.slice(colon + 1).trim(),
      );
    }
    element.removeAttribute('data-cj-math-style');
  }
}
