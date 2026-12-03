// Test-only loopback fixture for RS-5. It implements deliberately slow/error
// request shapes and records request/close state so the process suite can prove
// that SIGINT aborts owned work instead of leaving sockets behind.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';

const root = process.env.REDLIB_SIGNAL_ROOT ?? process.cwd();
const fixtures = join(root, 'tests/fixtures');
const mode = process.env.REDLIB_SIGNAL_MODE ?? 'headers';
const statePath = process.env.REDLIB_SIGNAL_STATE;
const fixture = (name) => readFileSync(join(fixtures, name), 'utf-8');
const partial = '<!DOCTYPE html><html><body><div id="column_one">';

let active = 0;
function record(event, extra = {}) {
  if (!statePath) return;
  mkdirSync(dirname(statePath), { recursive: true });
  appendFileSync(statePath, JSON.stringify({ event, active, ...extra }) + '\n');
}

const server = createServer((request, response) => {
  active += 1;
  const url = new URL(request.url ?? '/', 'http://fixture.invalid');
  record('request', { path: url.pathname, search: url.search });
  request.on('close', () => {
    active -= 1;
    record('close', { path: url.pathname });
  });

  if (mode === 'headers' || mode === 'pair-hold') {
    return;
  }

  if (mode === 'body') {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.write(partial);
    return;
  }

  if (mode === 'pair-first-error') {
    if (url.pathname.includes('/about/sidebar')) {
      response.writeHead(503, 'Service Unavailable').end('unavailable');
    }
    return;
  }

  if (mode === 'post-fallback') {
    if (url.pathname.startsWith('/r/')) {
      response.writeHead(404).end('not found');
      return;
    }
    return;
  }

  if (mode === 'large-wiki' && url.pathname === '/r/rust/wiki/index') {
    const words = 'large-wiki-content '.repeat(32_000);
    response.writeHead(200, { 'content-type': 'text/html' }).end(
      '<!DOCTYPE html><html><head><title>index - rust</title></head><body>' +
        `<div id="column_one"><div id="wiki"><div class="md"><p>${words}</p></div></div></div>` +
        '</body></html>'
    );
    return;
  }

  if (url.pathname === '/search') {
    const type = url.searchParams.get('type');
    const name =
      type === 'comment'
        ? 'comment-search-comments.html'
        : type === 'sr'
          ? 'subreddit-search.html'
          : type === 'user'
            ? 'user-search.html'
            : 'search-posts.html';
    response.writeHead(200, { 'content-type': 'text/html' }).end(fixture(name));
    return;
  }
  if (url.pathname === '/comments/t93ec3') {
    response.writeHead(200, { 'content-type': 'text/html' }).end(fixture('post-detail.html'));
    return;
  }
  response.writeHead(404).end('not found');
});

server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  process.stdout.write(`ORIGIN=http://127.0.0.1:${address.port}\n`);
});

function shutdown() {
  record('shutdown');
  server.closeAllConnections();
  server.close(() => process.exit(0));
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
