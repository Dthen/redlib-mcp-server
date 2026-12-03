import { jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Headers, Response } from 'node-fetch';
import type { OperationContext } from '../src/operations/types.js';
import type { RedlibBase } from '../src/request.js';

/**
 * RS-1 — search operations, shared schemas, typed errors and context.
 *
 * The recorder below drives the REAL `runOperation` dispatch with inputs that
 * have gone through the shared schemas, and captures the operation name, the
 * validated input object (so own-property presence is observable) and the
 * outbound URL at the existing fetch seam.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf-8');

const SEARCH_POSTS_HTML = fixture('search-posts.html');
const COMMENTS_HTML = fixture('comment-search-comments.html');
const AUTHOR_SEARCH_HTML = fixture('author-search.html');
const HIDDEN_SCORE_HTML = fixture('search-hidden-score.html');
const POST_SHAPED_COMMENT_SEARCH_HTML = fixture('comment-search.html');

/** A valid, genuinely empty page: the pinned templates still render #column_one. */
const EMPTY_LISTING_HTML =
  '<!DOCTYPE html><html lang="en"><head><title>Empty</title></head><body><main>' +
  '<div id="column_one"><div id="posts"></div></div></main></body></html>';

/** Synthetic error view derived from the pinned templates/error.html shape. */
const ERROR_VIEW_HTML =
  '<!DOCTYPE html><html lang="en"><head><title>Error: Subreddit not found</title></head><body><main>' +
  '<div id="error"><h1>Subreddit not found</h1></div></main></body></html>';

interface FetchCall {
  url: string;
  init: any;
}

const fetchCalls: FetchCall[] = [];
let respond: (url: string, init: any) => Response | Promise<Response>;

function makeResponse(status: number, body = '', location?: string): Response {
  const headers = new Headers();
  if (location) headers.set('location', location);
  return new Response(body, { status, headers });
}

async function fetchMock(input: unknown, init: any = {}): Promise<Response> {
  const url = String(input);
  fetchCalls.push({ url, init });
  return respond(url, init);
}

jest.unstable_mockModule('node-fetch', () => ({ default: fetchMock }));

let schemas: typeof import('../src/schemas.js');
let errors: typeof import('../src/errors.js');
let contextModule: typeof import('../src/operations/context.js');
let operations: typeof import('../src/operations/index.js');
let toolsModule: typeof import('../src/tools.js');
let requestModule: typeof import('../src/request.js');
let base: RedlibBase;

beforeAll(async () => {
  schemas = await import('../src/schemas.js');
  errors = await import('../src/errors.js');
  contextModule = await import('../src/operations/context.js');
  operations = await import('../src/operations/index.js');
  toolsModule = await import('../src/tools.js');
  requestModule = await import('../src/request.js');
  base = requestModule.normalizeRedlibBase('http://redlib.test:8080');
});

beforeEach(() => {
  fetchCalls.length = 0;
  respond = () => makeResponse(200, EMPTY_LISTING_HTML);
});

function makeContext(overrides: Partial<OperationContext> = {}): OperationContext {
  return {
    base,
    publicBaseUrl: 'https://www.reddit.com',
    fetch: fetchMock as any,
    ...overrides,
  };
}

const schemasByName = () => ({
  search_posts: schemas.searchPostsSchema,
  search_comments: schemas.searchCommentsSchema,
});

interface RecorderEntry {
  operation: 'search_posts' | 'search_comments';
  input: Record<string, unknown>;
  url: string | undefined;
  result: unknown;
}

async function record(
  operation: 'search_posts' | 'search_comments',
  raw: unknown,
  ctx: OperationContext = makeContext()
): Promise<RecorderEntry> {
  const input = schemasByName()[operation].parse(raw) as Record<string, unknown>;
  const before = fetchCalls.length;
  const result = await operations.runOperation(operation, input as never, ctx);
  return {
    operation,
    input,
    url: fetchCalls[before]?.url,
    result,
  };
}

describe('operation forwarding recorder — 14 schema properties', () => {
  const rows: Array<{
    property: string;
    operation: 'search_posts' | 'search_comments';
    raw: Record<string, unknown>;
    url: string;
    present: string[];
  }> = [
    {
      property: 'query (search_posts)',
      operation: 'search_posts',
      raw: { query: 'rust' },
      url: 'http://redlib.test:8080/search?q=rust&type=link&sort=relevance&limit=25',
      present: ['query'],
    },
    {
      property: 'subreddit (search_posts)',
      operation: 'search_posts',
      raw: { query: 'rust', subreddit: 'rust' },
      url: 'http://redlib.test:8080/r/rust/search?q=rust&restrict_sr=on&sort=relevance&limit=25',
      present: ['query', 'subreddit'],
    },
    {
      property: 'sort (search_posts)',
      operation: 'search_posts',
      raw: { query: 'rust', sort: 'comments' },
      url: 'http://redlib.test:8080/search?q=rust&type=link&sort=comments&limit=25',
      present: ['query', 'sort'],
    },
    {
      property: 't (search_posts)',
      operation: 'search_posts',
      raw: { query: 'rust', sort: 'top', t: 'week' },
      url: 'http://redlib.test:8080/search?q=rust&type=link&sort=top&t=week&limit=25',
      present: ['query', 'sort', 't'],
    },
    {
      property: 'limit (search_posts)',
      operation: 'search_posts',
      raw: { query: 'rust', limit: 7 },
      url: 'http://redlib.test:8080/search?q=rust&type=link&sort=relevance&limit=7',
      present: ['query', 'limit'],
    },
    {
      property: 'flair (search_posts)',
      operation: 'search_posts',
      raw: { query: 'rust', flair: 'discussion' },
      url:
        'http://redlib.test:8080/search?q=flair_name%3A%22discussion%22+rust&type=link&sort=relevance&limit=25',
      present: ['query', 'flair'],
    },
    {
      property: 'author (search_posts)',
      operation: 'search_posts',
      raw: { query: 'rust', author: 'spez' },
      url: 'http://redlib.test:8080/search?q=author%3Aspez+rust&type=link&sort=relevance&limit=25',
      present: ['query', 'author'],
    },
    {
      property: 'selftext (search_posts)',
      operation: 'search_posts',
      raw: { query: 'rust', selftext: 'ownership' },
      url: 'http://redlib.test:8080/search?q=selftext%3Aownership+rust&type=link&sort=relevance&limit=25',
      present: ['query', 'selftext'],
    },
    {
      property: 'self_post_only (search_posts)',
      operation: 'search_posts',
      raw: { query: 'rust', self_post_only: true },
      url: 'http://redlib.test:8080/search?q=self%3Ayes+rust&type=link&sort=relevance&limit=25',
      present: ['query', 'self_post_only'],
    },
    {
      property: 'query (search_comments)',
      operation: 'search_comments',
      raw: { query: 'borrow' },
      url: 'http://redlib.test:8080/search?q=borrow&type=comment&sort=relevance&limit=25',
      present: ['query'],
    },
    {
      property: 'subreddit (search_comments)',
      operation: 'search_comments',
      raw: { query: 'borrow', subreddit: 'rust' },
      url: 'http://redlib.test:8080/r/rust/search?q=borrow&type=comment&restrict_sr=on&sort=relevance&limit=25',
      present: ['query', 'subreddit'],
    },
    {
      property: 'sort (search_comments)',
      operation: 'search_comments',
      raw: { query: 'borrow', sort: 'new' },
      url: 'http://redlib.test:8080/search?q=borrow&type=comment&sort=new&limit=25',
      present: ['query', 'sort'],
    },
    {
      property: 't (search_comments)',
      operation: 'search_comments',
      raw: { query: 'borrow', t: 'month' },
      url: 'http://redlib.test:8080/search?q=borrow&type=comment&sort=relevance&t=month&limit=25',
      present: ['query', 't'],
    },
    {
      property: 'limit (search_comments)',
      operation: 'search_comments',
      raw: { query: 'borrow', limit: 3 },
      url: 'http://redlib.test:8080/search?q=borrow&type=comment&sort=relevance&limit=3',
      present: ['query', 'limit'],
    },
  ];

  it('covers all 14 properties across the two operations exactly once', () => {
    expect(rows).toHaveLength(14);
    expect(new Set(rows.map((row) => row.property)).size).toBe(14);
  });

  it.each(rows)('$property forwards to the real fetch seam', async (row) => {
    respond = () => makeResponse(200, EMPTY_LISTING_HTML);

    const entry = await record(row.operation, row.raw);

    expect(entry.operation).toBe(row.operation);
    expect(entry.url).toBe(row.url);

    // Validated input presence: the schema supplied defaults for `sort` and
    // `limit` even when the caller omitted them; every other optional property
    // is absent unless supplied.
    const expectedKeys = new Set([...row.present, 'sort', 'limit']);
    expect(Object.keys(entry.input).sort()).toEqual([...expectedKeys].sort());
    for (const key of row.present) {
      expect(Object.prototype.hasOwnProperty.call(entry.input, key)).toBe(true);
    }
    for (const key of ['subreddit', 't', 'flair', 'author', 'selftext', 'self_post_only']) {
      if (!row.present.includes(key)) {
        expect(Object.prototype.hasOwnProperty.call(entry.input, key)).toBe(false);
      }
    }
  });

  it('proves self_post_only false is present while omission is absent, without changing the URL', async () => {
    respond = () => makeResponse(200, EMPTY_LISTING_HTML);

    const omitted = await record('search_posts', { query: 'rust' });
    const explicitFalse = await record('search_posts', { query: 'rust', self_post_only: false });

    expect(explicitFalse.url).toBe(omitted.url);
    expect(Object.prototype.hasOwnProperty.call(omitted.input, 'self_post_only')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(explicitFalse.input, 'self_post_only')).toBe(true);
    expect(explicitFalse.input.self_post_only).toBe(false);
  });

  it('records the operation name and outbound URL for every call', async () => {
    respond = () => makeResponse(200, EMPTY_LISTING_HTML);

    const entry = await record('search_comments', { query: 'borrow' });
    expect(fetchCalls).toHaveLength(1);
    expect(entry).toMatchObject({
      operation: 'search_comments',
      url: 'http://redlib.test:8080/search?q=borrow&type=comment&sort=relevance&limit=25',
    });
  });
});

describe('operation results — fixture owners and key order', () => {
  it('search_posts returns the parsed fixture collection in baseline key order', async () => {
    respond = () => makeResponse(200, SEARCH_POSTS_HTML);

    const { result } = await record('search_posts', { query: 'rust', sort: 'top', t: 'week' });
    const payload = result as Record<string, unknown>;

    expect(payload.query).toBe('rust');
    expect(payload.sort).toBe('top');
    expect(payload.timeFilter).toBe('week');
    expect(payload.resultCount).toBe(25);
    expect(Array.isArray(payload.posts)).toBe(true);
    expect((payload.posts as unknown[]).length).toBe(25);
    expect(Object.keys(payload)).toEqual(['query', 'sort', 'timeFilter', 'resultCount', 'posts']);
  });

  it('search_comments returns parsed comments from the comment fixture', async () => {
    respond = () => makeResponse(200, COMMENTS_HTML);

    const { result } = await record('search_comments', { query: 'borrow' });
    const payload = result as Record<string, any>;

    expect(Object.keys(payload)).toEqual(['query', 'sort', 'resultCount', 'comments']);
    expect(payload.resultCount).toBe(3);
    expect(payload.comments.map((comment: any) => comment.author)).toEqual([
      'u/ferris_fan',
      'u/quiet_quokka',
      'u/spez',
    ]);
    expect(payload.comments[0]).toMatchObject({
      text: 'The borrow checker is right, and the error message says why.',
      score: 94,
      subreddit: 'rust',
    });
  });

  it('keeps the author-search and hidden-score fixture semantics at the operation boundary', async () => {
    respond = () => makeResponse(200, AUTHOR_SEARCH_HTML);
    const author = (await record('search_posts', { query: 'spez', author: 'spez' })).result as Record<string, any>;
    expect(author.resultCount).toBeGreaterThan(0);
    expect(author.posts.some((post: any) => post.author_flair === 'admin')).toBe(true);

    respond = () => makeResponse(200, HIDDEN_SCORE_HTML);
    const hidden = (await record('search_posts', { query: 'deepseek v4' })).result as Record<string, any>;
    expect(hidden.posts.length).toBeGreaterThan(0);
    for (const post of hidden.posts) {
      expect(post.score).toBeNull();
      expect(post.score_hidden).toBe(true);
    }
  });

  it('keeps a post-shaped comment-search page an empty success', async () => {
    respond = () => makeResponse(200, POST_SHAPED_COMMENT_SEARCH_HTML);

    const { result } = await record('search_comments', { query: 'posts' });
    expect(result).toMatchObject({ query: 'posts', resultCount: 0, comments: [] });
  });

  it('keeps a valid empty listing a successful empty result', async () => {
    respond = () => makeResponse(200, EMPTY_LISTING_HTML);

    const posts = (await record('search_posts', { query: 'nothing' })).result as Record<string, unknown>;
    expect(posts).toMatchObject({ resultCount: 0, posts: [] });

    const comments = (await record('search_comments', { query: 'nothing' })).result as Record<string, unknown>;
    expect(comments).toMatchObject({ resultCount: 0, comments: [] });
  });
});

describe('typed error classification at the operation boundary', () => {
  async function failure(promise: Promise<unknown>): Promise<InstanceType<typeof errors.OperationError>> {
    try {
      await promise;
    } catch (error) {
      expect(error).toBeInstanceOf(errors.OperationError);
      return error as InstanceType<typeof errors.OperationError>;
    }
    throw new Error('expected the operation to reject');
  }

  it('classifies invalid user segments as usage/2 before any request', async () => {
    const error = await failure(operations.runOperation('search_posts', { query: 'rust', subreddit: 'a/b' } as never, makeContext()));
    expect(error.error_type).toBe('usage');
    expect(error.exitCode).toBe(2);
    expect(fetchCalls).toHaveLength(0);
  });

  it('classifies an unusable configured base as config/2 without echoing it', async () => {
    const error = await failure(
      Promise.resolve().then(() => contextModule.resolveContext({ REDLIB_URL: 'not a url at all' }))
    );
    expect(error.error_type).toBe('config');
    expect(error.exitCode).toBe(2);
    expect(error.message).not.toContain('not a url at all');
  });

  it('classifies a final HTTP status as http/1 and keeps the status', async () => {
    respond = () => makeResponse(503);
    const error = await failure(operations.runOperation('search_posts', { query: 'rust' } as never, makeContext()));
    expect(error.error_type).toBe('http');
    expect(error.exitCode).toBe(1);
    expect(error.details.upstream_status).toBe(503);
  });

  it('classifies a network failure as network/1', async () => {
    respond = () => {
      throw new Error('socket hang up');
    };
    const error = await failure(operations.runOperation('search_posts', { query: 'rust' } as never, makeContext()));
    expect(error.error_type).toBe('network');
    expect(error.exitCode).toBe(1);
  });

  it('classifies the existing operation deadline as timeout/1 and honours the context limits', async () => {
    respond = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const abort = new Error('aborted');
          abort.name = 'AbortError';
          reject(abort);
        });
      });

    const ctx = makeContext({ limits: { timeoutMs: 15 } });
    const error = await failure(operations.runOperation('search_posts', { query: 'rust' } as never, ctx));
    expect(error.error_type).toBe('timeout');
    expect(error.exitCode).toBe(1);
    expect(error.message).toContain('15ms');
  });

  it('classifies the existing decompressed body cap as too_large/1', async () => {
    respond = () =>
      ({
        status: 200,
        headers: new Headers(),
        body: { destroy() {} },
        text: async () => {
          throw Object.assign(new Error('max size'), { type: 'max-size' });
        },
      }) as any;

    const error = await failure(operations.runOperation('search_comments', { query: 'borrow' } as never, makeContext()));
    expect(error.error_type).toBe('too_large');
    expect(error.exitCode).toBe(1);
  });

  it('classifies a recognised upstream error page as upstream/1', async () => {
    respond = () => makeResponse(200, ERROR_VIEW_HTML);
    const error = await failure(operations.runOperation('search_posts', { query: 'rust' } as never, makeContext()));
    expect(error.error_type).toBe('upstream');
    expect(error.exitCode).toBe(1);
    expect(error.message).toContain('Subreddit not found');
  });

  it('classifies an unsafe redirect as upstream/1', async () => {
    respond = () => makeResponse(302, '', 'https://evil.example/escape');
    const error = await failure(operations.runOperation('search_posts', { query: 'rust' } as never, makeContext()));
    expect(error.error_type).toBe('upstream');
    expect(error.exitCode).toBe(1);
  });

  it.each([
    ['invalid-segment', 'usage', 2],
    ['invalid-base', 'config', 2],
    ['http-status', 'http', 1],
    ['network', 'network', 1],
    ['timeout', 'timeout', 1],
    ['too-large', 'too_large', 1],
    ['unsafe-redirect', 'upstream', 1],
    ['redirect-loop', 'upstream', 1],
    ['too-many-redirects', 'upstream', 1],
    ['error-page', 'upstream', 1],
    ['unexpected-structure', 'upstream', 1],
  ] as const)('maps RedlibRequestError %s to %s/%d by code', (code, type, exitCode) => {
    const original = new requestModule.RedlibRequestError(code, 'typed message', code === 'http-status' ? 502 : undefined);
    const tagged = errors.tagOperationError(original);
    expect(tagged.error_type).toBe(type);
    expect(tagged.exitCode).toBe(exitCode);
    expect(tagged.message).toBe('typed message');
    expect(tagged.cause).toBe(original);
    if (code === 'http-status') expect(tagged.details.upstream_status).toBe(502);
  });

  it('tags an exception escaping a parser call as parse/1 and preserves message and cause', () => {
    const original = new Error('parser exploded');
    const tagged = errors.tagOperationError(original, 'parse');
    expect(tagged.error_type).toBe('parse');
    expect(tagged.exitCode).toBe(1);
    expect(tagged.message).toBe('parser exploded');
    expect(tagged.cause).toBe(original);
  });

  it('falls back to internal/1 for anything untyped', () => {
    const tagged = errors.tagOperationError({ unexpected: true });
    expect(tagged.error_type).toBe('internal');
    expect(tagged.exitCode).toBe(1);
  });

  it('does not reclassify an already tagged operation error', () => {
    const first = errors.tagOperationError(new Error('boom'), 'parse');
    expect(errors.tagOperationError(first)).toBe(first);
  });
});

describe('resolveContext — one owner of environment and normalisation', () => {
  it('uses the pinned defaults only when the variables are unset', () => {
    const ctx = contextModule.resolveContext({});
    expect(ctx.base.url).toBe('http://localhost:8080');
    expect(ctx.publicBaseUrl).toBe('https://www.reddit.com');
  });

  it('normalises the private base once and strips public-base trailing slashes', () => {
    const ctx = contextModule.resolveContext({
      REDLIB_URL: 'https://redlib.example/base///?query=ignored#fragment',
      REDLIB_PUBLIC_URL: 'https://www.reddit.com///',
    });
    expect(ctx.base).toEqual({
      url: 'https://redlib.example/base',
      origin: 'https://redlib.example',
      prefix: '/base',
      protocol: 'https:',
    });
    expect(ctx.publicBaseUrl).toBe('https://www.reddit.com');
  });

  it('does not fall back for an explicitly empty private base', () => {
    expect(() => contextModule.resolveContext({ REDLIB_URL: '' })).toThrow(errors.OperationError);
  });
});

describe('context identity reaches the fetch seam', () => {
  it('invokes the exact fetch function carried by the operation context', async () => {
    respond = () => makeResponse(200, EMPTY_LISTING_HTML);
    const seamFetch = jest.fn(fetchMock);
    const ctx = makeContext({ fetch: seamFetch as any });

    await operations.runOperation('search_posts', { query: 'rust' } as never, ctx);

    expect(seamFetch).toHaveBeenCalledTimes(1);
    expect(fetchCalls).toHaveLength(1);
  });
});

describe('MCP search adapters delegate to the same operations', () => {
  function register(runtime: import('../src/tools.js').ToolRuntime) {
    const registry: Record<string, { config: any; callback: (args: any) => Promise<any> }> = {};
    toolsModule.registerTools(
      {
        registerTool(name: string, config: any, callback: any) {
          registry[name] = { config, callback };
        },
      } as any,
      runtime
    );
    return registry;
  }

  it('search_posts returns the operation object inside the baseline envelope', async () => {
    respond = () => makeResponse(200, SEARCH_POSTS_HTML);
    const registry = register({ baseUrl: 'http://redlib.test:8080', fetch: fetchMock as any });

    const parsed = registry.search_posts.config.inputSchema.parse({ query: 'rust' });
    const response = await registry.search_posts.callback(parsed);
    const { result } = await record('search_posts', { query: 'rust' });

    expect(response.isError).not.toBe(true);
    expect(response.content).toHaveLength(1);
    expect(response.content[0].type).toBe('text');
    expect(JSON.parse(response.content[0].text)).toEqual(result);
  });

  it('search_comments preserves the baseline failure prefix', async () => {
    respond = () => makeResponse(503);
    const registry = register({ baseUrl: 'http://redlib.test:8080', fetch: fetchMock as any });

    const parsed = registry.search_comments.config.inputSchema.parse({ query: 'borrow' });
    const response = await registry.search_comments.callback(parsed);

    expect(response.isError).toBe(true);
    expect(response.content[0].text).toBe('Error searching comments: Redlib returned 503');
  });
});
