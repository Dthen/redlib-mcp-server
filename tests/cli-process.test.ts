import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { Writable } from 'node:stream';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { buildRegistry, productBindings, productDeclarations } from '../src/cli/declaration.js';
import type { CommandDeclaration, ExecutableBinding } from '../src/cli/declaration.js';
import { runCli as runCliInProcess } from '../src/cli/main.js';
import { runOperation } from '../src/operations/index.js';
import type { OperationContext } from '../src/operations/types.js';
import { normalizeRedlibBase } from '../src/request.js';
import * as schemas from '../src/schemas.js';

/**
 * Compiled CLI process proof: real bin path, closed stdin, exact streams,
 * owned loopback fixtures, child-only process-creation denial and MCP-SDK
 * resolution denial.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const node = process.execPath;
const bin = join(root, 'dist', 'cli', 'index.js');
if (!existsSync(bin)) {
  throw new Error(
    `Missing ${bin}; build first with: ${node} node_modules/typescript/bin/tsc -p tsconfig.json`
  );
}
const loopbackGuard = join(root, 'checks', 'loopback-only.cjs');
const noChildGuard = join(root, 'checks', 'no-child-process.cjs');
const denyMcp = join(root, 'checks', 'deny-mcp-sdk.mjs');

const suppliedScratch = process.env.REDLIB_TEST_SCRATCH;
const suppliedPorts = process.env.REDLIB_TEST_PORTS;
const suppliedAudit = process.env.REDLIB_TEST_NETWORK_AUDIT;
const supplied = [suppliedScratch, suppliedPorts, suppliedAudit];
if (supplied.some(Boolean) && !supplied.every(Boolean)) {
  throw new Error(
    'REDLIB_TEST_SCRATCH, REDLIB_TEST_PORTS and REDLIB_TEST_NETWORK_AUDIT must be supplied together'
  );
}
const fallbackScratch = supplied.every(Boolean)
  ? undefined
  : mkdtempSync(join(tmpdir(), 'redlib-cli-process-'));
const scratch = suppliedScratch ?? fallbackScratch!;
const ports = suppliedPorts ?? join(scratch, 'ports');
const networkAudit = suppliedAudit ?? join(scratch, 'network-audit.jsonl');
if (fallbackScratch) {
  mkdirSync(join(scratch, 'home'), { recursive: true });
  mkdirSync(join(scratch, 'tmp'), { recursive: true });
  mkdirSync(join(scratch, 'cache'), { recursive: true });
  writeFileSync(ports, '');
  writeFileSync(networkAudit, '');
}

const ownedChildren = new Set<ChildProcess>();
function own(child: ChildProcess): ChildProcess {
  ownedChildren.add(child);
  child.once('close', () => ownedChildren.delete(child));
  return child;
}

async function reapOwned(): Promise<void> {
  const children = [...ownedChildren];
  ownedChildren.clear();
  await Promise.all(
    children.map(async (child) => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill('SIGKILL');
      await closeWithDeadline(child, 1000).catch(() => undefined);
    })
  );
}

const postsHtml = readFileSync(join(root, 'tests/fixtures/search-posts.html'), 'utf-8');
const commentsHtml = readFileSync(join(root, 'tests/fixtures/comment-search-comments.html'), 'utf-8');

let server: ReturnType<typeof createServer>;
let origin: string;
let requests: string[] = [];
let auditCounter = 0;

interface ChildResult {
  status: number | null;
  stdout: string;
  stderr: string;
  audit: Array<{ pid: number; event: string; method?: string }>;
}

function readAudit(path: string): Array<{ pid: number; event: string; method?: string }> {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf-8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

async function runCli(
  args: string[],
  options: { redlibUrl?: string; publicUrl?: string; loader?: boolean; openStdin?: boolean } = {}
): Promise<ChildResult> {
  auditCounter += 1;
  const processAudit = join(scratch, `process-audit-${process.pid}-${auditCounter}.jsonl`);
  rmSync(processAudit, { force: true });
  const preloads = [`--require=${loopbackGuard}`, `--require=${noChildGuard}`];
  if (options.loader) preloads.push(`--experimental-loader=${denyMcp}`);

  const child = own(spawn(node, [bin, ...args], {
    cwd: root,
    stdio: [options.openStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    env: {
      PATH: '/usr/bin:/bin',
      HOME: join(scratch, 'home'),
      TMPDIR: join(scratch, 'tmp'),
      XDG_CACHE_HOME: join(scratch, 'cache'),
      LANG: 'C',
      TZ: 'UTC',
      REDLIB_URL: options.redlibUrl ?? origin,
      REDLIB_PUBLIC_URL: options.publicUrl ?? origin,
      REDLIB_TEST_SCRATCH: scratch,
      REDLIB_TEST_PORTS: ports,
      REDLIB_TEST_NETWORK_AUDIT: networkAudit,
      REDLIB_TEST_PHASE: 'rs2-cli-child',
      REDLIB_TEST_PROCESS_AUDIT: processAudit,
      NODE_OPTIONS: preloads.join(' '),
      NODE_NO_WARNINGS: '1',
    },
  }));
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const status = await closeWithDeadline(child, 15000);
  child.stdin?.destroy();
  const audit = readAudit(processAudit);
  const loaded = audit.filter((entry) => entry.event === 'guard-loaded');
  expect(loaded.length).toBeGreaterThan(0);
  expect(new Set(loaded.map((entry) => entry.pid)).size).toBe(1);
  expect(audit.filter((entry) => entry.event === 'attempted')).toEqual([]);
  return { status, stdout, stderr, audit };
}

interface SignalHarness {
  origin: string;
  statePath: string;
  child: ReturnType<typeof spawn>;
  close: () => Promise<void>;
}

interface SignalStateEntry {
  event: string;
  active: number;
  path?: string;
}

function readSignalState(path: string): SignalStateEntry[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf-8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

async function waitFor<T>(read: () => T | undefined, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error('signal harness deadline');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function startSignalHarness(mode: string): Promise<SignalHarness> {
  auditCounter += 1;
  const statePath = join(scratch, `signal-state-${process.pid}-${auditCounter}.jsonl`);
  rmSync(statePath, { force: true });
  const child = own(spawn(node, [join(root, 'checks', 'signal-harness.mjs')], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: '/usr/bin:/bin',
      HOME: join(scratch, 'home'),
      TMPDIR: join(scratch, 'tmp'),
      XDG_CACHE_HOME: join(scratch, 'cache'),
      LANG: 'C',
      TZ: 'UTC',
      REDLIB_SIGNAL_MODE: mode,
      REDLIB_SIGNAL_ROOT: root,
      REDLIB_SIGNAL_STATE: statePath,
      REDLIB_TEST_SCRATCH: scratch,
      REDLIB_TEST_PORTS: ports,
      REDLIB_TEST_NETWORK_AUDIT: networkAudit,
      REDLIB_TEST_PHASE: 'rs5-signal-harness',
      NODE_OPTIONS: `--require=${loopbackGuard}`,
      NODE_NO_WARNINGS: '1',
    },
  }));
  const origin = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('signal harness startup'));
    }, 5000);
    let buffer = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const match = /^ORIGIN=(\S+)$/m.exec(buffer);
      if (!match) return;
      clearTimeout(timer);
      resolve(match[1]);
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('signal harness exited early'));
    });
  });
  return {
    origin,
    statePath,
    child,
    close: async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      await closeWithDeadline(child, 2000).catch(() => undefined);
    },
  };
}

function signalCli(
  args: string[],
  origin: string,
  auditPath: string,
  options: { stdoutFd?: number; stderrFd?: number } = {}
) {
  return own(spawn(node, [bin, ...args], {
    cwd: root,
    stdio: [
      'ignore',
      options.stdoutFd ?? 'pipe',
      options.stderrFd ?? 'pipe',
    ] as any,
    env: {
      PATH: '/usr/bin:/bin',
      HOME: join(scratch, 'home'),
      TMPDIR: join(scratch, 'tmp'),
      XDG_CACHE_HOME: join(scratch, 'cache'),
      LANG: 'C',
      TZ: 'UTC',
      REDLIB_URL: origin,
      REDLIB_PUBLIC_URL: origin,
      REDLIB_TEST_SCRATCH: scratch,
      REDLIB_TEST_PORTS: ports,
      REDLIB_TEST_NETWORK_AUDIT: networkAudit,
      REDLIB_TEST_PHASE: 'rs5-signal-cli',
      REDLIB_TEST_PROCESS_AUDIT: auditPath,
      NODE_OPTIONS: `--require=${loopbackGuard} --require=${noChildGuard}`,
      NODE_NO_WARNINGS: '1',
    },
  }));
}

async function runSignalScenario(
  args: string[],
  mode: string,
  options: { signal?: boolean; signalDelayMs?: number; minRequests?: number } = {}
): Promise<{ status: number | null; stdout: string; stderr: string; state: SignalStateEntry[] }> {
  const harness = await startSignalHarness(mode);
  try {
    auditCounter += 1;
    const processAudit = join(scratch, `signal-process-audit-${process.pid}-${auditCounter}.jsonl`);
    rmSync(processAudit, { force: true });
    const child = signalCli(args, harness.origin, processAudit);
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    if (options.signal !== false) {
      await waitFor(() =>
        readSignalState(harness.statePath).filter((entry) => entry.event === 'request').length >=
        (options.minRequests ?? 1)
          ? true
          : undefined
      );
      await new Promise((resolve) => setTimeout(resolve, options.signalDelayMs ?? 40));
      child.kill('SIGINT');
    }

    const status = await closeWithDeadline(child, 15000);
    await waitFor(() =>
      readSignalState(harness.statePath).at(-1)?.active === 0 ? true : undefined
    );
    const state = readSignalState(harness.statePath);
    return { status, stdout, stderr, state };
  } finally {
    await harness.close();
  }
}

function closeWithDeadline(child: ChildProcess, timeoutMs = 2000): Promise<number | null> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error: Error | null, code?: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeListener('close', onClose);
      child.removeListener('error', onError);
      if (error) reject(error);
      else resolve(code ?? null);
    };
    const onClose = (code: number | null): void => finish(null, code);
    const onError = (error: Error): void => finish(error);
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(new Error('child close deadline'));
    }, timeoutMs);
    child.once('close', onClose);
    child.once('error', onError);
  });
}

beforeAll(async () => {
  mkdirSync(join(scratch, 'home'), { recursive: true });
  mkdirSync(join(scratch, 'tmp'), { recursive: true });
  mkdirSync(join(scratch, 'cache'), { recursive: true });
  server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://fixture.invalid');
    requests.push(`${url.pathname}${url.search}`);
    if (!url.pathname.endsWith('/search')) {
      response.writeHead(404).end('');
      return;
    }
    const body = url.searchParams.get('type') === 'comment' ? commentsHtml : postsHtml;
    response.writeHead(200, { 'content-type': 'text/html' }).end(body);
  });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${port}`;
  const registered = existsSync(ports)
    ? readFileSync(ports, 'utf-8').split(/\s+/).filter(Boolean)
    : [];
  if (!registered.includes(String(port))) appendFileSync(ports, `${port}\n`);
});

afterEach(async () => {
  await reapOwned();
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  await reapOwned();
  if (fallbackScratch) rmSync(fallbackScratch, { recursive: true, force: true });
});

beforeEach(() => {
  requests = [];
});

describe('compiled bin and manifest', () => {
  it('emits the exact shebang as the first compiled line', () => {
    expect(readFileSync(bin, 'utf-8').split('\n')[0]).toBe('#!/usr/bin/env node');
  });

  it('declares both bin entries in package.json and only the root lock bin changed', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8'));
    const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf-8'));
    expect(pkg.bin).toEqual({
      redlib: 'dist/cli/index.js',
      'redlib-mcp-server': 'dist/index.js',
    });
    expect(lock.packages[''].bin).toEqual(pkg.bin);
  });
});

describe('compiled CLI — help/version with closed stdin', () => {
  it('writes root help to stdout with empty stderr and no child process', async () => {
    const result = await runCli(['--help']);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('Commands:');
    expect(result.stdout).toContain('search-posts');
    expect(result.stdout).toContain('search-comments');
    expect(result.audit.filter((entry) => entry.event === 'guard-loaded').length).toBeGreaterThan(0);
    expect(result.audit.filter((entry) => entry.event === 'attempted')).toEqual([]);
  });

  it('writes the package version', async () => {
    const result = await runCli(['--version']);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe('redlib 2.0.0\n');
  });

  it('does not wait for stdin', async () => {
    const result = await runCli(['--version'], { openStdin: true });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('redlib 2.0.0\n');
  });

  it('runs help and an operation with MCP SDK resolution denied', async () => {
    const help = await runCli(['--help'], { loader: true });
    expect(help.status).toBe(0);
    expect(help.stderr).toBe('');

    const operation = await runCli(['search-posts', 'rust', '--limit=1', '--json'], { loader: true });
    expect(operation.status).toBe(0);
    expect(operation.stderr).toBe('');
    expect(JSON.parse(operation.stdout).resultCount).toBe(1);
  });
});

describe('compiled CLI — both searches over owned loopback fixtures', () => {
  it('search-posts returns the baseline JSON object and honours limit 0', async () => {
    const result = await runCli(['search-posts', 'rust', '--limit=0', '--json']);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    const payload = JSON.parse(result.stdout);
    expect(Object.keys(payload)).toEqual(['query', 'sort', 'resultCount', 'posts']);
    expect(payload).toEqual({ query: 'rust', sort: 'relevance', resultCount: 0, posts: [] });
    expect(result.stdout.endsWith('\n')).toBe(true);
    expect(requests).toEqual(['/search?q=rust&type=link&sort=relevance']);
    expect(result.audit.filter((entry) => entry.event === 'attempted')).toEqual([]);
  });

  it('search-comments returns the parsed comments and selected limit', async () => {
    const result = await runCli(['search-comments', 'borrow', '--limit=2', '--json']);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    const payload = JSON.parse(result.stdout);
    expect(Object.keys(payload)).toEqual(['query', 'sort', 'resultCount', 'comments']);
    expect(payload.resultCount).toBe(2);
    expect(payload.comments).toHaveLength(2);
    expect(requests).toEqual(['/search?q=borrow&type=comment&sort=relevance&limit=2']);
  });

  it('maps every search-posts option onto the operation URL', async () => {
    const result = await runCli([
      'search-posts',
      'rust',
      '--subreddit',
      'rust',
      '--sort',
      'top',
      '--time-filter',
      'week',
      '--limit',
      '2',
      '--flair',
      'discussion',
      '--author',
      'spez',
      '--selftext',
      'ownership',
      '--self-post-only',
      '--json',
    ]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    const request = new URL(`http://fixture.invalid${requests[0]}`);
    expect(request.pathname).toBe('/r/rust/search');
    expect(request.searchParams.get('q')).toBe(
      'self:yes selftext:ownership author:spez flair_name:"discussion" rust'
    );
    expect(request.searchParams.get('type')).toBeNull();
    expect(request.searchParams.get('restrict_sr')).toBe('on');
    expect(request.searchParams.get('sort')).toBe('top');
    expect(request.searchParams.get('t')).toBe('week');
    expect(request.searchParams.get('limit')).toBe('2');
  });

  it('maps every search-comments option onto the operation URL', async () => {
    const result = await runCli([
      'search-comments',
      'borrow',
      '--subreddit',
      'rust',
      '--sort',
      'new',
      '--time-filter',
      'month',
      '--limit',
      '3',
      '--json',
    ]);
    expect(result.status).toBe(0);
    const request = new URL(`http://fixture.invalid${requests[0]}`);
    expect(request.pathname).toBe('/r/rust/search');
    expect(request.searchParams.get('q')).toBe('borrow');
    expect(request.searchParams.get('type')).toBe('comment');
    expect(request.searchParams.get('restrict_sr')).toBe('on');
    expect(request.searchParams.get('sort')).toBe('new');
    expect(request.searchParams.get('t')).toBe('month');
    expect(request.searchParams.get('limit')).toBe('3');
  });

  it('keeps repeated --json idempotent on a successful operation', async () => {
    const result = await runCli(['search-posts', 'rust', '--json', '--json']);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout).resultCount).toBe(25);
  });

  it('treats --json after -- as a literal query in human output', async () => {
    const result = await runCli(['search-posts', '--', '--json']);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('Results for "--json"');
    expect(requests[0]).toContain('q=--json');
  });

  it('renders human output with empty stderr', async () => {
    const result = await runCli(['search-posts', 'rust', '--limit=1']);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('Results for "rust"');
    expect(result.stdout).toContain('1. ');
  });

  it('returns a typed config failure without touching HTTP', async () => {
    const result = await runCli(['search-posts', 'rust', '--json'], { redlibUrl: 'not a url' });
    expect(result.status).toBe(2);
    expect(result.stderr).toBe('');
    const payload = JSON.parse(result.stdout);
    expect(payload).toMatchObject({ outcome: 'cli_error', error_type: 'config', error_details: {} });
    expect(result.stdout).not.toContain('not a url');
    expect(requests).toEqual([]);
  });
});

describe('operation context cancellation forwarding', () => {
  it('delivers the caller signal to the fetch seam for all nine non-post operations', async () => {
    const listing = '<!DOCTYPE html><html><body><div id="column_one"></div></body></html>';
    const wiki =
      '<!DOCTYPE html><html><body><div id="column_one"></div>' +
      '<div id="wiki"><div class="md"></div></div></body></html>';
    const controller = new AbortController();
    controller.abort();

    const cases = [
      ['search_posts', schemas.searchPostsSchema, { query: 'x' }],
      ['get_posts', schemas.getPostsSchema, { subreddit: 'rust' }],
      ['search_subreddits', schemas.searchSubredditsSchema, { query: 'x' }],
      ['search_users', schemas.searchUsersSchema, { query: 'x' }],
      ['get_subreddit_info', schemas.getSubredditInfoSchema, { subreddit: 'rust' }],
      ['get_user', schemas.getUserSchema, { username: 'spez' }],
      ['get_front_page', schemas.getFrontPageSchema, {}],
      ['search_comments', schemas.searchCommentsSchema, { query: 'x' }],
      ['get_wiki_page', schemas.getWikiPageSchema, { subreddit: 'rust' }],
    ] as const;

    for (const [name, schema, raw] of cases) {
      let calls = 0;
      const context: OperationContext = {
        base: normalizeRedlibBase('http://redlib.test:8080'),
        publicBaseUrl: 'https://www.reddit.com',
        signal: controller.signal,
        fetch: (async (url: string, init: any) => {
          calls += 1;
          expect(init?.signal).toBeInstanceOf(AbortSignal);
          expect(init.signal.aborted).toBe(true);
          const body = url.includes('/wiki') || url.includes('/about/sidebar') ? wiki : listing;
          return new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
        }) as never,
      };
      await runOperation(name, schema.parse(raw) as never, context);
      expect(calls).toBeGreaterThan(0);
    }
  });
});

describe('RS-5 cancellation and process semantics', () => {
  it('exits 130 with one human interrupted diagnostic before headers', async () => {
    const result = await runSignalScenario(['search-posts', 'rust'], 'headers');
    expect(result.status).toBe(130);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('redlib: interrupted: Interrupted\n');
    expect(result.state.at(-1)?.active).toBe(0);
  });

  it('classifies SIGINT during body consumption as interrupted in JSON mode', async () => {
    const result = await runSignalScenario(['search-posts', 'rust', '--json'], 'body');
    expect(result.status).toBe(130);
    expect(result.stderr).toBe('');
    const payload = JSON.parse(result.stdout);
    expect(Object.keys(payload)).toEqual(['error', 'outcome', 'error_type', 'error_details']);
    expect(payload).toMatchObject({
      outcome: 'cli_error',
      error_type: 'interrupted',
      error_details: {},
    });
    expect(result.state.at(-1)?.active).toBe(0);
  });

  it('keeps a genuine pair HTTP error instead of a SIGINT classification', async () => {
    const result = await runSignalScenario(
      ['subreddit-info', 'rust', '--json'],
      'pair-first-error',
      { signal: false }
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toBe('');
    const payload = JSON.parse(result.stdout);
    expect(payload.error_type).toBe('http');
    expect(payload.error_details).toEqual({ upstream_status: 503 });
    expect(payload.error).not.toContain('timed out');
    expect(result.state.at(-1)?.active).toBe(0);
  });

  it('classifies SIGINT on both pair legs as interrupted', async () => {
    const result = await runSignalScenario(['subreddit-info', 'rust', '--json'], 'pair-hold');
    expect(result.status).toBe(130);
    expect(JSON.parse(result.stdout).error_type).toBe('interrupted');
    expect(result.state.at(-1)?.active).toBe(0);
  });

  it('classifies SIGINT during post headers and body as interrupted', async () => {
    const headers = await runSignalScenario(['post', 't93ec3', '--json'], 'headers');
    expect(headers.status).toBe(130);
    expect(JSON.parse(headers.stdout).error_type).toBe('interrupted');

    const body = await runSignalScenario(['post', 't93ec3', '--json'], 'body');
    expect(body.status).toBe(130);
    expect(JSON.parse(body.stdout).error_type).toBe('interrupted');
  });

  it('classifies SIGINT during the post 404 fallback as interrupted', async () => {
    const result = await runSignalScenario(
      ['post', 't93ec3', '--subreddit', 'rust', '--json'],
      'post-fallback',
      { minRequests: 2 }
    );
    expect(result.status).toBe(130);
    expect(JSON.parse(result.stdout).error_type).toBe('interrupted');
    expect(result.state.filter((entry) => entry.event === 'request').map((entry) => entry.path))
      .toEqual(['/r/rust/comments/t93ec3', '/user/rust/comments/t93ec3']);
    expect(result.state.at(-1)?.active).toBe(0);
  });

  it('never appends a replacement document after a primary stdout failure', async () => {
    const result = spawnSync(
      '/bin/bash',
      [
        '-o',
        'pipefail',
        '-c',
        '"$0" "$@" | head -c 0',
        node,
        bin,
        '--help',
      ],
      {
        cwd: root,
        encoding: 'utf-8',
        timeout: 15000,
        env: {
          PATH: '/usr/bin:/bin',
          HOME: join(scratch, 'home'),
          TMPDIR: join(scratch, 'tmp'),
          XDG_CACHE_HOME: join(scratch, 'cache'),
          LANG: 'C',
          TZ: 'UTC',
          REDLIB_TEST_SCRATCH: scratch,
          REDLIB_TEST_PORTS: ports,
          REDLIB_TEST_NETWORK_AUDIT: networkAudit,
          REDLIB_TEST_PHASE: 'rs5-epipe',
          NODE_OPTIONS: `--require=${loopbackGuard}`,
          NODE_NO_WARNINGS: '1',
        },
      }
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).not.toContain('Unhandled');
    expect(result.stderr).not.toContain('EPIPE');
  });

  it('preserves usage/config exits when stderr fails and returns 1 for primary stdout failure', async () => {
    const collector = () => {
      let text = '';
      const stream = new Writable({
        write(chunk, _encoding, callback) {
          text += chunk.toString();
          callback();
        },
      });
      return { stream, text: () => text };
    };
    const failing = () =>
      new Writable({
        write(_chunk, _encoding, callback) {
          callback(new Error('closed stream'));
        },
      });

    const stdout = collector();
    const stderr = collector();
    const usage = await runCliInProcess(['unknown'], {
      registry: buildRegistry(),
      env: {},
      stdout: stdout.stream,
      stderr: failing(),
    });
    expect(usage.exitCode).toBe(2);
    expect(stdout.text()).toBe('');

    const config = await runCliInProcess(['search-posts', 'rust'], {
      registry: buildRegistry(),
      env: { REDLIB_URL: 'not a url' },
      stdout: collector().stream,
      stderr: failing(),
    });
    expect(config.exitCode).toBe(2);

    const jsonUsage = await runCliInProcess(['--json', 'unknown'], {
      registry: buildRegistry(),
      env: {},
      stdout: failing(),
      stderr: collector().stream,
    });
    expect(jsonUsage.exitCode).toBe(1);

    const version = await runCliInProcess(['--version'], {
      registry: buildRegistry(),
      env: {},
      stdout: failing(),
      stderr: collector().stream,
    });
    expect(version.exitCode).toBe(1);
    expect(stderr.text()).toBe('');
  });

  it('gives SIGINT precedence during recovery even when stdout is unavailable', async () => {
    const slowDeclaration: CommandDeclaration = {
      id: 'rs5-slow',
      summary: 'Slow test command.',
      description: 'Test-only slow command.',
      operands: [],
      flags: [],
      schema: z.object({}),
    };
    const slowBinding: ExecutableBinding = {
      execute: async () => {
        await new Promise((resolve) => setTimeout(resolve, 80));
        return {};
      },
      render: () => 'unused',
    };
    const registry = buildRegistry(
      [...productDeclarations, slowDeclaration],
      { ...productBindings, 'rs5-slow': slowBinding }
    );
    const pending = runCliInProcess(['rs5-slow', '--json'], {
      registry,
      env: {},
      stdout: new Writable({
        write(_chunk, _encoding, callback) {
          callback(new Error('closed stream'));
        },
      }),
      stderr: new Writable({
        write(_chunk, _encoding, callback) {
          callback();
        },
      }),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.emit('SIGINT');
    const result = await pending;
    expect(result.exitCode).toBe(130);
    expect(result.error_type).toBe('interrupted');
  });

  it('gives SIGINT precedence during a slow diagnostics write', async () => {
    const errorDeclaration: CommandDeclaration = {
      id: 'rs5-error',
      summary: 'Error test command.',
      description: 'Test-only failing command.',
      operands: [],
      flags: [],
      schema: z.object({}),
    };
    const errorBinding: ExecutableBinding = {
      execute: async () => {
        throw new Error('boom');
      },
      render: () => 'unused',
    };
    const registry = buildRegistry(
      [...productDeclarations, errorDeclaration],
      { ...productBindings, 'rs5-error': errorBinding }
    );
    let stderr = '';
    const slowStderr = new Writable({
      write(chunk, _encoding, callback) {
        stderr += chunk.toString();
        setTimeout(callback, 80);
      },
    });
    const pending = runCliInProcess(['rs5-error'], {
      registry,
      env: {},
      stdout: new Writable({
        write(_chunk, _encoding, callback) {
          callback();
        },
      }),
      stderr: slowStderr,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.emit('SIGINT');
    const result = await pending;
    expect(result.exitCode).toBe(130);
    expect(result.error_type).toBe('interrupted');
    expect(stderr).toBe('redlib: internal: Unexpected internal failure\n');
  });

  it('handles the render-to-write seam without emitting a replacement document', async () => {
    const renderDeclaration: CommandDeclaration = {
      id: 'rs5-render',
      summary: 'Render seam test command.',
      description: 'Test-only render command.',
      operands: [],
      flags: [],
      schema: z.object({}),
    };
    const renderBinding: ExecutableBinding = {
      execute: async () => ({}),
      render: () => {
        process.emit('SIGINT');
        return 'document';
      },
    };
    const registry = buildRegistry(
      [...productDeclarations, renderDeclaration],
      { ...productBindings, 'rs5-render': renderBinding }
    );
    let stdout = '';
    let stderr = '';
    const result = await runCliInProcess(['rs5-render'], {
      registry,
      env: {},
      stdout: new Writable({
        write(chunk, _encoding, callback) {
          stdout += chunk.toString();
          callback();
        },
      }),
      stderr: new Writable({
        write(chunk, _encoding, callback) {
          stderr += chunk.toString();
          callback();
        },
      }),
    });
    expect(result.exitCode).toBe(130);
    expect(stdout).toBe('');
    expect(stderr).toBe('redlib: interrupted: Interrupted\n');
  });

  it('preserves actual lone-surrogate data in JSON beyond argv replacement', async () => {
    const loneDeclaration: CommandDeclaration = {
      id: 'rs5-lone',
      summary: 'Lone surrogate test command.',
      description: 'Test-only serialization command.',
      operands: [],
      flags: [],
      schema: z.object({}),
    };
    const loneBinding: ExecutableBinding = {
      execute: async () => ({ value: '\uD800' }),
      render: (result) => (result as { value: string }).value,
    };
    const registry = buildRegistry(
      [...productDeclarations, loneDeclaration],
      { ...productBindings, 'rs5-lone': loneBinding }
    );
    let stdout = '';
    const result = await runCliInProcess(['rs5-lone', '--json'], {
      registry,
      env: {},
      stdout: new Writable({
        write(chunk, _encoding, callback) {
          stdout += chunk.toString();
          callback();
        },
      }),
      stderr: new Writable({
        write(_chunk, _encoding, callback) {
          callback();
        },
      }),
    });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ value: '\uD800' });
  });

  it('flushes a small document through a paused pipe', async () => {
    const child = own(spawn(node, [bin, '--version'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: '/usr/bin:/bin',
        HOME: join(scratch, 'home'),
        TMPDIR: join(scratch, 'tmp'),
        XDG_CACHE_HOME: join(scratch, 'cache'),
        LANG: 'C',
        TZ: 'UTC',
        REDLIB_TEST_SCRATCH: scratch,
        REDLIB_TEST_PORTS: ports,
        REDLIB_TEST_NETWORK_AUDIT: networkAudit,
        REDLIB_TEST_PHASE: 'rs5-slow-pipe',
        NODE_OPTIONS: `--require=${loopbackGuard}`,
        NODE_NO_WARNINGS: '1',
      },
    }));
    let stdout = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    const ended = once(child.stdout!, 'end');
    child.stdout?.pause();
    const status = await closeWithDeadline(child, 5000);
    child.stdout?.resume();
    await ended;
    expect(status).toBe(0);
    expect(stdout).toBe('redlib 2.0.0\n');
  });

  it('handles Unicode and lone-surrogate query bytes without crashing', async () => {
    const unicode = await runCli(['search-posts', 'café 😀', '--json']);
    expect(unicode.status).toBe(0);
    expect(unicode.stderr).toBe('');
    expect(JSON.parse(unicode.stdout).query).toBe('café 😀');

    const lone = await runCli(['search-posts', '\uD800', '--json']);
    expect(lone.status).toBe(0);
    expect(lone.stderr).toBe('');
    expect(() => JSON.parse(lone.stdout)).not.toThrow();
  });
  it('abandons a full large-document pipe promptly on SIGINT, without draining', async () => {
    const harness = await startSignalHarness('large-wiki');
    auditCounter += 1;
    const auditPath = join(scratch, `large-process-audit-${process.pid}-${auditCounter}.jsonl`);
    const child = signalCli(['wiki', 'rust', '--json'], harness.origin, auditPath);
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    await waitFor(() =>
      readSignalState(harness.statePath).some((entry) => entry.event === 'request')
        ? true
        : undefined
    );
    // Read one byte to prove the child entered its stdout write, then stop
    // reading so the pipe backpressures before SIGINT.
    await waitFor(() => (child.stdout?.read(1) ? true : undefined));
    child.stdout?.pause();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const started = Date.now();
    child.kill('SIGINT');
    const status = await closeWithDeadline(child, 2000);
    expect(Date.now() - started).toBeLessThan(1500);
    expect(status).toBe(130);
    expect(stderr).toBe('');
    child.stdout?.destroy();
    await waitFor(() =>
      readSignalState(harness.statePath).at(-1)?.active === 0 ? true : undefined
    );
    await harness.close();
  });

  it('flushes the large document exactly when the reader resumes', async () => {
    const harness = await startSignalHarness('large-wiki');
    auditCounter += 1;
    const auditPath = join(scratch, `large-process-audit-${process.pid}-${auditCounter}.jsonl`);
    const child = signalCli(['wiki', 'rust', '--json'], harness.origin, auditPath);
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.stdout?.pause();
    await waitFor(() =>
      readSignalState(harness.statePath).some((entry) => entry.event === 'request')
        ? true
        : undefined
    );
    await new Promise((resolve) => setTimeout(resolve, 80));
    child.stdout?.resume();
    const status = await closeWithDeadline(child, 5000);
    expect(status).toBe(0);
    expect(stderr).toBe('');
    const payload = JSON.parse(stdout);
    expect(payload.title).toBe('index');
    expect(payload.content.length).toBeGreaterThan(500_000);
    await harness.close();
  });

  it('handles a real mid-write EPIPE after a partial large read', async () => {
    const harness = await startSignalHarness('large-wiki');
    auditCounter += 1;
    const auditPath = join(scratch, `large-process-audit-${process.pid}-${auditCounter}.jsonl`);
    const child = signalCli(['wiki', 'rust', '--json'], harness.origin, auditPath);
    let bytes = 0;
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.stdout?.on('data', (chunk: Buffer) => {
      bytes += chunk.byteLength;
      if (bytes >= 4096) child.stdout?.destroy();
    });
    const status = await closeWithDeadline(child, 5000);
    expect(status).toBe(1);
    expect(bytes).toBeGreaterThan(0);
    expect(stderr).not.toContain('Unhandled');
    expect(stderr).not.toContain('EPIPE');
    await harness.close();
  });

  it('releases a stalled diagnostic stream after a real SIGINT child', async () => {
    const script = `
      import { Writable } from 'node:stream';
      import { buildRegistry } from '${join(root, 'dist/cli/declaration.js')}';
      import { runCli } from '${join(root, 'dist/cli/main.js')}';
      const stderr = new Writable({
        write(_chunk, _encoding, _callback) {
          process.stdout.write('WRITE\\n');
          setTimeout(() => {}, 1000);
        },
      });
      const result = await runCli(['search-posts', 'rust'], {
        registry: buildRegistry(),
        env: { REDLIB_URL: 'not a url' },
        stdout: process.stdout,
        stderr,
      });
      if (result.abandonedOutput) process.exit(130);
      process.exitCode = result.exitCode;
    `;
    const child = own(spawn(node, ['--input-type=module', '-e', script], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: '/usr/bin:/bin',
        HOME: join(scratch, 'home'),
        TMPDIR: join(scratch, 'tmp'),
        XDG_CACHE_HOME: join(scratch, 'cache'),
        LANG: 'C',
        TZ: 'UTC',
        REDLIB_TEST_SCRATCH: scratch,
        REDLIB_TEST_PORTS: ports,
        REDLIB_TEST_NETWORK_AUDIT: networkAudit,
        REDLIB_TEST_PHASE: 'rs5-real-diagnostic',
        NODE_OPTIONS: `--require=${loopbackGuard}`,
        NODE_NO_WARNINGS: '1',
      },
    }));
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    await waitFor(() => (stdout.includes('WRITE\n') ? true : undefined));
    child.kill('SIGINT');
    const status = await closeWithDeadline(child, 2000);
    expect(stdout).toContain('WRITE');
    expect(stderr).toBe('');
    expect(status).toBe(130);
  });

  it('returns 1 for a real read-only stdout descriptor at startup', async () => {
    const fd = openSync('/dev/null', 'r');
    try {
      const child = own(spawn(node, [bin, '--version'], {
        cwd: root,
        stdio: ['ignore', fd, 'pipe'] as any,
        env: {
          PATH: '/usr/bin:/bin',
          HOME: join(scratch, 'home'),
          TMPDIR: join(scratch, 'tmp'),
          XDG_CACHE_HOME: join(scratch, 'cache'),
          LANG: 'C',
          TZ: 'UTC',
          REDLIB_TEST_SCRATCH: scratch,
          REDLIB_TEST_PORTS: ports,
          REDLIB_TEST_NETWORK_AUDIT: networkAudit,
          REDLIB_TEST_PHASE: 'rs5-read-only-stdout',
          NODE_OPTIONS: `--require=${loopbackGuard}`,
          NODE_NO_WARNINGS: '1',
        },
      }));
      const status = await closeWithDeadline(child, 5000);
      expect(status).toBe(1);
    } finally {
      closeSync(fd);
    }
  });

  it('preserves a human usage exit 2 with a real read-only stderr descriptor', async () => {
    const fd = openSync('/dev/null', 'r');
    try {
      const child = own(spawn(node, [bin, 'unknown'], {
        cwd: root,
        stdio: ['ignore', 'pipe', fd] as any,
        env: {
          PATH: '/usr/bin:/bin',
          HOME: join(scratch, 'home'),
          TMPDIR: join(scratch, 'tmp'),
          XDG_CACHE_HOME: join(scratch, 'cache'),
          LANG: 'C',
          TZ: 'UTC',
          REDLIB_TEST_SCRATCH: scratch,
          REDLIB_TEST_PORTS: ports,
          REDLIB_TEST_NETWORK_AUDIT: networkAudit,
          REDLIB_TEST_PHASE: 'rs5-read-only-stderr',
          NODE_OPTIONS: `--require=${loopbackGuard}`,
          NODE_NO_WARNINGS: '1',
        },
      }));
      let stdout = '';
      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
      });
      const status = await closeWithDeadline(child, 5000);
      expect(status).toBe(2);
      expect(stdout).toBe('');
    } finally {
      closeSync(fd);
    }
  });

  it('preserves backend exit 1 when stderr is unavailable', async () => {
    const harness = await startSignalHarness('pair-first-error');
    const fd = openSync('/dev/null', 'r');
    try {
      auditCounter += 1;
      const child = signalCli(
        ['subreddit-info', 'rust'],
        harness.origin,
        join(scratch, `fd-process-audit-${process.pid}-${auditCounter}.jsonl`),
        { stderrFd: fd }
      );
      const status = await closeWithDeadline(child, 3000);
      expect(status).toBe(1);
    } finally {
      closeSync(fd);
      await harness.close();
    }
  });

  it('preserves interrupted exit 130 when stderr is unavailable', async () => {
    const harness = await startSignalHarness('headers');
    const fd = openSync('/dev/null', 'r');
    try {
      auditCounter += 1;
      const child = signalCli(
        ['search-posts', 'rust'],
        harness.origin,
        join(scratch, `fd-process-audit-${process.pid}-${auditCounter}.jsonl`),
        { stderrFd: fd }
      );
      child.stdout?.pause();
      await waitFor(() =>
        readSignalState(harness.statePath).some((entry) => entry.event === 'request')
          ? true
          : undefined
      );
      child.kill('SIGINT');
      const status = await closeWithDeadline(child, 2000);
      expect(status).toBe(130);
    } finally {
      closeSync(fd);
      await harness.close();
    }
  });
  it('reaps a simulated held owned child when the deadline fires', async () => {
    const child = own(
      spawn(node, ['-e', 'setInterval(() => {}, 1000)'], {
        stdio: 'ignore',
      })
    );
    await expect(closeWithDeadline(child, 50)).rejects.toThrow('child close deadline');
    expect(child.killed).toBe(true);
    await waitFor(() =>
      child.signalCode === 'SIGKILL' || child.exitCode !== null ? true : undefined
    );
    expect(ownedChildren.has(child)).toBe(false);
  });
});

describe('native separation controls', () => {
  it('denies MCP SDK resolution while zod still resolves', () => {
    const mcp = spawnSync(
      node,
      [
        `--experimental-loader=${denyMcp}`,
        '--no-warnings',
        '-e',
        "import('@modelcontextprotocol/server').then(() => process.exit(0), () => process.exit(3))",
      ],
      { cwd: root, encoding: 'utf-8', timeout: 15000, env: { PATH: '/usr/bin:/bin', NODE_NO_WARNINGS: '1' } }
    );
    expect(mcp.status).toBe(3);

    const zod = spawnSync(
      node,
      [`--experimental-loader=${denyMcp}`, '--no-warnings', '-e', "import('zod').then(() => process.exit(0), () => process.exit(4))"],
      { cwd: root, encoding: 'utf-8', timeout: 15000, env: { PATH: '/usr/bin:/bin', NODE_NO_WARNINGS: '1' } }
    );
    expect(zod.status).toBe(0);
  });

  it('rejects and audits a child-process attempt before creation', () => {
    const auditPath = join(scratch, `process-control-${process.pid}.jsonl`);
    rmSync(auditPath, { force: true });
    const result = spawnSync(
      node,
      ['-e', "require('node:child_process').spawn(process.execPath, ['-e', ''])",],
      {
        cwd: root,
        encoding: 'utf-8',
        timeout: 15000,
        env: {
          PATH: '/usr/bin:/bin',
          REDLIB_TEST_PROCESS_AUDIT: auditPath,
          NODE_OPTIONS: `--require=${noChildGuard}`,
        },
      }
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('REDLIB_TEST_PROCESS_DENIED');
    const audit = readAudit(auditPath);
    expect(audit.some((entry) => entry.event === 'guard-loaded')).toBe(true);
    expect(audit.filter((entry) => entry.event === 'attempted')).toEqual([
      expect.objectContaining({ method: 'spawn' }),
    ]);
  });
});
