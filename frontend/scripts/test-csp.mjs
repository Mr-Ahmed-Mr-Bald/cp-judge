import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync, readFileSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { dirname, resolve, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rm } from 'node:fs/promises';

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(frontend, 'dist/frontend/browser');
const index = readFileSync(join(dist, 'index.html'), 'utf8');
assert(!/<style\b|<script\b(?![^>]*\bsrc=)|\son\w+\s*=/i.test(index), 'Build must contain only external scripts/styles and no HTML event handlers');
const cache = join(homedir(), '.cache/ms-playwright');
const candidates = [process.env.CHROME_BIN, '/usr/bin/chromium', '/usr/bin/google-chrome'];
if (existsSync(cache)) for (const entry of readdirSync(cache)) candidates.push(join(cache, entry, 'chrome-linux64/chrome'));
const chrome = candidates.find(path => path && existsSync(path));
assert(chrome, 'Install Chromium or set CHROME_BIN to its executable');
const problemDir = resolve(frontend, '../engine/problems');
const problems = readdirSync(problemDir).filter(slug => existsSync(join(problemDir, slug, 'statement.md'))).map((slug, id) => {
  const config = JSON.parse(readFileSync(join(problemDir, slug, 'config.json')));
  return {id: id + 1, slug, title: config.title, time_limit_ms: config.time_limit, memory_limit_mb: config.memory_limit, tags: config.tags || [], test_count: 3, statement_md: readFileSync(join(problemDir, slug, 'statement.md'), 'utf8')};
});
const user = {id: 1, email: 'csp@example.com', handle: 'cspuser', role: 'USER', created_at: new Date().toISOString()};
const token = 'e30.' + Buffer.from(JSON.stringify({sub: '1', exp: Math.floor(Date.now() / 1000) + 3600})).toString('base64url') + '.test';
const verdicts = [null, 'AC', 'WA', 'TL', 'ML', 'RE', 'CE', 'JE'];
const submission = id => ({id, problem_id: problems[0].id, problem_slug: problems[0].slug, problem_title: problems[0].title, status: id === 1 ? 'RUNNING' : 'DONE', source_code: 'int main() { return 0; }', verdict: verdicts[id - 1], current_test: id === 1 ? 1 : null, failed_test: id === 3 ? 1 : null, created_at: user.created_at, judged_at: id > 1 ? user.created_at : null});
const mime = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.ico': 'image/x-icon'};
const server = createServer((req, res) => {
  // Test the user's exact policy, not a relaxed policy for tests.
  res.setHeader('Content-Security-Policy', "default-src 'self';");
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname.startsWith('/api/')) {
    let body;
    if (pathname === '/api/me') body = user;
    else if (pathname === '/api/login') body = {access_token: token, token_type: 'bearer'};
    else if (pathname === '/api/problems') body = problems;
    else if (pathname.startsWith('/api/problems/')) body = problems.find(p => p.slug === pathname.slice('/api/problems/'.length));
    else if (pathname === '/api/submissions') body = [submission(2), submission(3)];
    else if (pathname.startsWith('/api/submissions/')) body = submission(Number(pathname.split('/').at(-1)));
    res.setHeader('Content-Type', 'application/json');
    setTimeout(() => res.end(JSON.stringify(body ?? {})), 60); // Exercise loading states too.
    return;
  }
  const file = resolve(dist, '.' + pathname);
  const regular = file.startsWith(dist + '/') && existsSync(file) && statSync(file).isFile();
  res.setHeader('Content-Type', regular ? mime[extname(file)] || 'application/octet-stream' : 'text/html');
  res.end(regular ? readFileSync(file) : index);
});
const profile = mkdtempSync(join(tmpdir(), 'cp-judge-csp-'));
let browser, socket, stopBrowser;
let chromeErrors = '';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = spawn(chrome, ['--headless', '--no-sandbox', '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']});
  browser.stderr.on('data', chunk => { chromeErrors += chunk; });
  browser.on('error', error => { chromeErrors += error.message; });
  for (let i = 0; !existsSync(join(profile, 'DevToolsActivePort')); i++) {
    if (i > 150 || browser.exitCode !== null) throw Error('Chrome failed to start: ' + chromeErrors);
    await delay(100);
  }
  const debugPort = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
  const pages = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let nextId = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const {resolve, reject, timer} = pending.get(message.id);
      clearTimeout(timer); pending.delete(message.id);
      if (message.error) reject(Error(JSON.stringify(message.error))); else resolve(message.result);
    }
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout: ' + method)); }, 10000);
      pending.set(id, {resolve, reject, timer}); socket.send(JSON.stringify({id, method, params}));
    });
  }
  stopBrowser = () => send('Browser.close');
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  async function waitFor(expression) {
    for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await delay(50); }
    throw Error('Page did not become ready: ' + expression + '\n' + await evaluate('document.body.innerText') + '\n' + JSON.stringify(await evaluate('window.cspViolations')));
  }
  await send('Page.enable');
  await send('Runtime.enable');
  // Captures early violations, including styles during route loading.
  await send('Page.addScriptToEvaluateOnNewDocument', {source: `window.cspViolations = []; document.addEventListener('securitypolicyviolation', e => window.cspViolations.push({directive:e.effectiveDirective, blocked:e.blockedURI, sample:e.sample}));`});
  let visited = 0;
  async function visit(path, ready) {
    await send('Page.navigate', {url: origin + path});
    await waitFor(ready);
    await delay(100);
    const violations = await evaluate('window.cspViolations');
    assert.deepEqual(violations, [], path + ': CSP violations');
    assert.equal(await evaluate('document.querySelectorAll("style, [onload], [onclick], [onerror]").length'), 0, path + ': inline style/script handler elements');
    visited++;
    console.log('CSP passed:', path);
  }
  await visit('/problems', '!!document.querySelector("app-problem-list table")');
  assert.equal(await evaluate('getComputedStyle(document.querySelector("app-header .bar")).position'), 'sticky');
  await evaluate('document.querySelector("app-header .icon-btn").click()');
  assert.equal(await evaluate('document.documentElement.dataset.theme'), 'light');
  await visit('/register', '!!document.querySelector("app-register form")');
  await visit('/login', '!!document.querySelector("app-login form")');
  // Test Angular's input and submit handlers with script-src inline forbidden.
  await evaluate(`for (const [id, value] of [['email','csp@example.com'],['password','test-password']]) { const input = document.getElementById(id); input.value = value; input.dispatchEvent(new Event('input', {bubbles:true})); } document.querySelector('form').requestSubmit();`);
  await waitFor('location.pathname === "/problems" && !!document.querySelector("app-header .handle")');
  assert.deepEqual(await evaluate('window.cspViolations'), []);
  for (const problem of problems) {
    await visit('/problems/' + problem.slug, '!!document.querySelector(".statement p")');
    assert.equal(await evaluate('document.querySelectorAll(".katex-error").length'), 0, problem.slug + ': KaTeX parse errors');
    assert.equal(await evaluate('document.querySelectorAll("[data-cj-math-style]").length'), 0, problem.slug + ': unprocessed math styles');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("app-problem-detail .layout")).display'), 'grid');
    if (problem.statement_md.includes('$')) {
      assert(await evaluate('!!document.querySelector(".katex [style]")'), problem.slug + ': math geometry missing');
      assert(await evaluate('document.querySelector(".katex").getBoundingClientRect().width > 0'), problem.slug + ': math invisible');
    }
    for (const font of await evaluate(`Array.from(document.fonts).filter(f => f.family.startsWith('KaTeX')).map(f => f.status)`)) assert.notEqual(font, 'error');
  }
  await visit('/submissions', '!!document.querySelector("app-my-submissions table")');
  for (let id = 1; id <= 8; id++) {
    await visit('/submissions/' + id, '!!document.querySelector("app-submission-detail .facts")');
    if (id === 1) assert.equal(await evaluate('document.querySelector(".progress > div").style.width'), '33%');
    else assert(await evaluate('document.querySelector(".verdict-card .big").style.color.length > 0'));
  }
  await visit('/settings', '!!document.querySelector("app-settings form")');
  await visit('/not-a-route', '!!document.querySelector("app-not-found h1")');
  assert.equal(await evaluate('getComputedStyle(document.querySelector("app-not-found .narrow")).textAlign'), 'center');
  await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true});
  await visit('/problems/' + problems[0].slug, '!!document.querySelector(".statement p")');
  assert(await evaluate('document.querySelector(".layout").getBoundingClientRect().width < 400'));
  console.log(`Passed ${visited} page/state checks under default-src 'self', including all ${problems.length} real statements, login, theme, progress, verdicts and mobile layout.`);
} finally {
  if (stopBrowser && socket?.readyState === WebSocket.OPEN) await stopBrowser().catch(() => {});
  if (socket) socket.close();
  if (browser) {
    browser.kill('SIGTERM');
    if (browser.exitCode === null) await Promise.race([once(browser, 'exit'), delay(3000)]);
    if (browser.exitCode === null) { browser.kill('SIGKILL'); await once(browser, 'exit'); }
  }
  server.closeAllConnections();
  server.close();
  await rm(profile, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
}
