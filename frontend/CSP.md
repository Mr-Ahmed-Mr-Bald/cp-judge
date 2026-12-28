# Content Security Policy

The production build supports this Nginx header without additional hosts,
nonces, `unsafe-inline`, `unsafe-hashes`, or `unsafe-eval`:

```nginx
add_header Content-Security-Policy "default-src 'self';" always;
```

Replace the deployed frontend build after updating the source. Merely changing
the header cannot make an older build compatible.

## How it works

- Production critical CSS inlining is disabled in `angular.json`. This removes
  both the inline stylesheet and the stylesheet link's generated `onload`
  handler. JavaScript and CSS minification remain enabled.
- Component CSS lives in `src/components.css`, scoped by component selectors,
  and is bundled into the external global stylesheet. Keep future component
  CSS there instead of adding Angular `styles` or `styleUrls` that inject
  runtime `<style>` elements.
- Static styles in templates use CSS classes. Angular event bindings such as
  `(click)` register listeners from JavaScript; they are not HTML `onclick`
  attributes.
- KaTeX output is still rendered as HTML, preserving its existing layout and
  fonts. Only KaTeX-generated style declarations are deferred into inert data
  attributes. After Angular inserts the HTML, `applyMathStyles` applies each
  property through the element's `style.setProperty` API and removes the data
  attribute. Raw statement HTML stays escaped and KaTeX's `trust` option stays
  disabled.

CSP permits trusted JavaScript to set individual style properties. Consequently,
style attributes can appear in DevTools after rendering even with
`style-src-attr 'none'`. They are written by the trusted external application
code; inline styles are not parsed from the statement HTML. This preserves
KaTeX's variable equation geometry without allowing injected inline CSS.
See [MDN's explanation of style-src-attr](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/style-src-attr).

Theme changes and progress indicators likewise use trusted JavaScript DOM
properties. CSS and KaTeX fonts are served from the same origin. Markdown images
on other origins remain blocked unless their hosts are explicitly allowed.

## Verification

```bash
cd frontend
npm run test:csp
```

This builds production assets, serves them with exactly `default-src 'self'`,
and drives headless Chromium through the pages and every stored statement.
API calls use local fixtures; no real accounts, database, or judging jobs are
created. Checks include CSP violations, math geometry, component styles,
login events, theme switching, loading states, submission progress, verdicts,
and mobile layout. Chromium is required; set `CHROME_BIN` if it is not in a
standard installation path or the Playwright browser cache.

These guarantees apply to production builds. Angular's development server can
inject styles for development tooling and is not the deployment target.
