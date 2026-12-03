import { jest } from '@jest/globals';
import { Writable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * RS-3 A-POST CLI cases: post arity/flags, raw hint, comment-sort precedence,
 * limit conversion, typed status retention, guards, reference/config failures,
 * parse classification and the successful JSON shape. All HTTP is an owned
 * loopback fixture.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const POST_DETAIL_HTML = readFileSync(join(__dirname, 'fixtures', 'post-detail.html'), 'utf-8');
const PARSER_SENTINEL = 'PARSER_SENTINEL_RS3';

// Established parser-fault pattern: mock ONLY parsePostDetails, delegating to
// the real parser for ordinary pages. The CLI modules are imported after the
// mock is registered so the operation graph sees it.
const realParsers = await import('../src/parsers.js');
jest.unstable_mockModule('../src/parsers.js', () => ({
  ...realParsers,
  parsePostDetails: (...args: Parameters<typeof realParsers.parsePostDetails>) => {
    if (String(args[0]).includes(PARSER_SENTINEL)) throw new Error(PARSER_SENTINEL);
    return realParsers.parsePostDetails(...args);
  },
}));

let buildRegistry: typeof import('../src/cli/declaration.js')['buildRegistry'];
let runCli: typeof import('../src/cli/main.js')['runCli'];

let server: ReturnType<typeof createServer>;
let origin: string;
let requests: string[] = [];

function collector(): { stream: Writable; text: () => string } {
  let text = '';
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      text += chunk.toString();
      callback();
    },
  });
  return { stream, text: () => text };
}

async function invoke(argv: string[], env: Record<string, string | undefined> = { REDLIB_URL: origin, REDLIB_PUBLIC_URL: origin }) {
  const stdout = collector();
  const stderr = collector();
  const result = await runCli(argv, {
    registry: buildRegistry(),
    env,
    stdout: stdout.stream,
    stderr: stderr.stream,
  });
  return { ...result, stdout: stdout.text(), stderr: stderr.text() };
}

function expectHumanUsage(result: Awaited<ReturnType<typeof invoke>>, reason: string) {
  expect(result.exitCode).toBe(2);
  expect(result.error_type).toBe('usage');
  expect(result.reason).toBe(reason);
  expect(result.stdout).toBe('');
  expect(result.stderr).toMatch(/^redlib: usage: .+\n$/);
}

function expectJsonUsage(result: Awaited<ReturnType<typeof invoke>>, reason: string) {
  expect(result.exitCode).toBe(2);
  expect(result.error_type).toBe('usage');
  expect(result.reason).toBe(reason);
  expect(result.stderr).toBe('');
  const document = JSON.parse(result.stdout);
  expect(Object.keys(document)).toEqual(['error', 'outcome', 'error_type', 'error_details']);
  expect(document.outcome).toBe('cli_error');
  expect(document.error_type).toBe('usage');
  expect(document.error_details).toEqual({});
}

beforeAll(async () => {
  ({ buildRegistry } = await import('../src/cli/declaration.js'));
  ({ runCli } = await import('../src/cli/main.js'));
  server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://fixture.invalid');
    requests.push(`${url.pathname}${url.search}`);
    const path = url.pathname;

    if (path === '/comments/status500') {
      response.writeHead(500, 'Internal Server Error').end('boom');
      return;
    }
    if (path === '/comments/parsersentinel') {
      response.writeHead(200, { 'content-type': 'text/html' }).end(
        `${POST_DETAIL_HTML}\n<!-- ${PARSER_SENTINEL} -->`
      );
      return;
    }
    if (path === '/comments/badtitle') {
      response.writeHead(200, { 'content-type': 'text/html' }).end(
        '<!DOCTYPE html><html><head><title>Bad</title></head><body>' +
          '<div class="post" id="t93ec3"><h1 class="post_title"><a href="/r/test/comments/t93ec3/"></a></h1>' +
          '<span class="post_author">u/a</span><span class="post_subreddit">r/test</span>' +
          '<div class="post_body"></div></div></body></html>'
      );
      return;
    }
    if (path === '/comments/badid') {
      response.writeHead(200, { 'content-type': 'text/html' }).end(
        '<!DOCTYPE html><html><head><title>No id</title></head><body>' +
          '<div class="post"><h1 class="post_title"><a href="">No id</a></h1>' +
          '<span class="post_author">u/a</span><span class="post_subreddit">r/test</span>' +
          '<div class="post_body"></div></div></body></html>'
      );
      return;
    }
    if (path === '/comments/mismatch') {
      response.writeHead(200, { 'content-type': 'text/html' }).end(
        POST_DETAIL_HTML.replace(/t93ec3/g, 'abc123')
      );
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' }).end(POST_DETAIL_HTML);
  });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  requests = [];
});

describe('post command — help, arity and flag validation', () => {
  it('requires exactly one post reference', async () => {
    expectHumanUsage(await invoke(['post']), 'missing-operand:POST_REF');
    expectHumanUsage(await invoke(['post', 'one', 'two']), 'extra-operand:two');
  });

  it('validates the comment-sort enum before dispatch', async () => {
    expectJsonUsage(
      await invoke(['post', 't93ec3', '--comment-sort', 'bogus', '--json']),
      'schema:--comment-sort'
    );
  });

  it('maps raw hints without path validation', async () => {
    const result = await invoke(['post', 't93ec3', '--subreddit', 'bad/hint', '--limit=0', '--json']);
    // --limit is not a post option: this first assertion pins applicability.
    expectJsonUsage(result, 'inapplicable-option:--limit');

    const rawHint = await invoke(['post', 't93ec3', '--subreddit', 'bad/hint', '--json']);
    expect(rawHint.exitCode).toBe(0);
    expect(requests).toEqual(['/comments/t93ec3']);

    requests = [];
    const validHint = await invoke(['post', 't93ec3', '--subreddit', 'rust', '--json']);
    expect(validHint.exitCode).toBe(0);
    expect(requests).toEqual(['/r/rust/comments/t93ec3']);
  });

  it('rejects wrong-command and duplicate options', async () => {
    expectHumanUsage(
      await invoke(['post', 't93ec3', '--feed', 'all']),
      'inapplicable-option:--feed'
    );
    expectHumanUsage(
      await invoke(['post', 't93ec3', '--comment-sort', 'top', '--comment-sort', 'new']),
      'duplicate-option:--comment-sort'
    );
  });
});

describe('post command — comment limits', () => {
  it('returns empty comments for limit 0 without skipping the request', async () => {
    const result = await invoke(['post', 't93ec3', '--comment-limit=0', '--json']);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    const payload = JSON.parse(result.stdout);
    expect(payload.id).toBe('t93ec3');
    expect(payload.comments).toEqual([]);
    expect(requests).toEqual(['/comments/t93ec3']);
  });

  it.each(['-1', '1.5', '1e3', '0x10', '9'.repeat(400)])(
    'rejects invalid comment limit %s',
    async (value) => {
      expectJsonUsage(
        await invoke(['post', 't93ec3', `--comment-limit=${value}`, '--json']),
        'invalid-limit:--comment-limit'
      );
    }
  );

  it('accepts a large finite integer above the safe-integer range', async () => {
    const result = await invoke(['post', 't93ec3', '--comment-limit=9007199254740993', '--json']);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(Array.isArray(JSON.parse(result.stdout).comments)).toBe(true);
  });
});

describe('post command — comment-sort precedence', () => {
  it('explicit --comment-sort overrides a sort embedded in the reference', async () => {
    const result = await invoke([
      'post',
      'https://www.reddit.com/comments/t93ec3/?sort=old',
      '--comment-sort',
      'new',
      '--json',
    ]);
    expect(result.exitCode).toBe(0);
    expect(requests).toEqual(['/comments/t93ec3?sort=new']);
  });

  it('omission preserves the reference sort', async () => {
    const result = await invoke([
      'post',
      'https://www.reddit.com/comments/t93ec3/?sort=old',
      '--json',
    ]);
    expect(result.exitCode).toBe(0);
    expect(requests).toEqual(['/comments/t93ec3?sort=old']);
  });
});

describe('post command — reference and configuration failures', () => {
  it('rejects an unparseable reference as usage with zero HTTP', async () => {
    const result = await invoke(['post', 'not-a-valid-ref', '--json']);
    expect(result.exitCode).toBe(2);
    expect(result.error_type).toBe('usage');
    expect(result.stderr).toBe('');
    const document = JSON.parse(result.stdout);
    expect(Object.keys(document)).toEqual(['error', 'outcome', 'error_type', 'error_details']);
    expect(document.error_type).toBe('usage');
    expect(document.error).toContain('Unsupported post reference');
    expect(requests).toEqual([]);
  });

  it('treats an invalid hint as absent for a bare share fragment', async () => {
    const result = await invoke(['post', 's/token123', '--subreddit', 'bad/hint']);
    expect(result.exitCode).toBe(2);
    expect(result.error_type).toBe('usage');
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(/^redlib: usage: .*share reference requires subreddit.*\n$/i);
    expect(requests).toEqual([]);
  });

  it('returns typed config/2 for an unusable private base with zero HTTP', async () => {
    const result = await invoke(['post', 't93ec3', '--json'], { REDLIB_URL: 'not a url' });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe('');
    const payload = JSON.parse(result.stdout);
    expect(payload).toMatchObject({ outcome: 'cli_error', error_type: 'config', error_details: {} });
    expect(result.stdout).not.toContain('not a url');
    expect(requests).toEqual([]);
  });
});

describe('post command — status retention and availability guards', () => {
  it('retains the failed HTTP status in the ordered JSON document', async () => {
    const result = await invoke(['post', 'status500', '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe('');
    const payload = JSON.parse(result.stdout);
    expect(Object.keys(payload)).toEqual(['error', 'outcome', 'error_type', 'error_details']);
    expect(payload).toMatchObject({
      outcome: 'cli_error',
      error_type: 'http',
      error_details: { upstream_status: 500 },
    });
    expect(payload.error).toBe('Redlib returned HTTP 500');
  });

  it('uses the exact human diagnostic shape for an HTTP failure', async () => {
    const result = await invoke(['post', 'status500']);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('redlib: http: Redlib returned HTTP 500\n');
  });

  it.each([
    ['badtitle', 'no title'],
    ['badid', 'no valid post ID'],
    ['mismatch', 'Post ID mismatch'],
  ])('classifies the %s guard as upstream/1', async (postId) => {
    const result = await invoke(['post', postId, '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe('');
    const payload = JSON.parse(result.stdout);
    expect(payload.error_type).toBe('upstream');
    expect(payload.error_details).toEqual({});
  });
});

describe('post command — successful JSON and common flags', () => {
  it('classifies a real parser fault through operation and CLI as parse/1 without leaking', async () => {
    const result = await invoke(['post', 'parsersentinel', '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe('');
    const payload = JSON.parse(result.stdout);
    expect(Object.keys(payload)).toEqual(['error', 'outcome', 'error_type', 'error_details']);
    expect(payload.error_type).toBe('parse');
    expect(payload.error).toBe('Could not parse the Redlib response');
    expect(result.stdout).not.toContain(PARSER_SENTINEL);
    expect(requests).toEqual(['/comments/parsersentinel']);
  });

  it('returns the post object with one selected comment and empty stderr', async () => {
    const result = await invoke(['post', 't93ec3', '--comment-limit=1', '--json', '--json']);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    const payload = JSON.parse(result.stdout);
    expect(payload.id).toBe('t93ec3');
    expect(typeof payload.title).toBe('string');
    expect(Array.isArray(payload.comments)).toBe(true);
    expect(payload.comments).toHaveLength(1);
    expect(requests).toEqual(['/comments/t93ec3']);
  });
});
