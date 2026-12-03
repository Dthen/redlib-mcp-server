import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeRedlibBase } from '../src/request.js';
import { buildRegistry } from '../src/cli/declaration.js';
import { runCli } from '../src/cli/main.js';
import { runOperation } from '../src/operations/index.js';
import type { OperationContext } from '../src/operations/types.js';
import * as schemas from '../src/schemas.js';

/**
 * RS-4 forwarding recorder: one row per schema property across the ten
 * operations. The recorder sees the operation name, the validated input object
 * (own-property presence, so defaults are visible) and every outbound URL.
 * Fixtures are the existing page owners; this suite supplements them.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf-8');

const POST_DETAIL = fixture('post-detail.html');
const LISTING = '<!DOCTYPE html><html><body><div id="column_one"></div></body></html>';
const WIKI = '<!DOCTYPE html><html><body><div id="column_one"></div><div id="wiki"><div class="md"></div></div></body></html>';

type Operation = keyof typeof schemasByOperation;

const schemasByOperation = {
  search_posts: schemas.searchPostsSchema,
  get_posts: schemas.getPostsSchema,
  get_post: schemas.getPostSchema,
  search_subreddits: schemas.searchSubredditsSchema,
  search_users: schemas.searchUsersSchema,
  get_subreddit_info: schemas.getSubredditInfoSchema,
  get_user: schemas.getUserSchema,
  get_front_page: schemas.getFrontPageSchema,
  search_comments: schemas.searchCommentsSchema,
  get_wiki_page: schemas.getWikiPageSchema,
} as const;

interface Row {
  property: string;
  operation: Operation;
  raw: Record<string, unknown>;
  urls: string[];
}

const url = (path: string) => `http://redlib.test:8080${path}`;

const rows: Row[] = [
  // search_posts — nine properties
  { property: 'query', operation: 'search_posts', raw: { query: 'rust' }, urls: [url('/search?q=rust&type=link&sort=relevance&limit=25')] },
  { property: 'subreddit', operation: 'search_posts', raw: { query: 'rust', subreddit: 'rust' }, urls: [url('/r/rust/search?q=rust&restrict_sr=on&sort=relevance&limit=25')] },
  { property: 'sort', operation: 'search_posts', raw: { query: 'rust', sort: 'comments' }, urls: [url('/search?q=rust&type=link&sort=comments&limit=25')] },
  { property: 't', operation: 'search_posts', raw: { query: 'rust', sort: 'top', t: 'week' }, urls: [url('/search?q=rust&type=link&sort=top&t=week&limit=25')] },
  { property: 'limit', operation: 'search_posts', raw: { query: 'rust', limit: 7 }, urls: [url('/search?q=rust&type=link&sort=relevance&limit=7')] },
  { property: 'flair', operation: 'search_posts', raw: { query: 'rust', flair: 'Help' }, urls: [url('/search?q=flair_name%3A%22Help%22+rust&type=link&sort=relevance&limit=25')] },
  { property: 'author', operation: 'search_posts', raw: { query: 'rust', author: 'spez' }, urls: [url('/search?q=author%3Aspez+rust&type=link&sort=relevance&limit=25')] },
  { property: 'selftext', operation: 'search_posts', raw: { query: 'rust', selftext: 'ownership' }, urls: [url('/search?q=selftext%3Aownership+rust&type=link&sort=relevance&limit=25')] },
  { property: 'self_post_only', operation: 'search_posts', raw: { query: 'rust', self_post_only: true }, urls: [url('/search?q=self%3Ayes+rust&type=link&sort=relevance&limit=25')] },

  // get_posts — four properties
  { property: 'subreddit', operation: 'get_posts', raw: { subreddit: 'rust' }, urls: [url('/r/rust/hot')] },
  { property: 'sort', operation: 'get_posts', raw: { subreddit: 'rust', sort: 'new' }, urls: [url('/r/rust/new')] },
  { property: 't', operation: 'get_posts', raw: { subreddit: 'rust', sort: 'top', t: 'week' }, urls: [url('/r/rust/top?t=week')] },
  { property: 'limit', operation: 'get_posts', raw: { subreddit: 'rust', limit: 7 }, urls: [url('/r/rust/hot')] },

  // get_post — four properties
  { property: 'postId', operation: 'get_post', raw: { postId: 't93ec3' }, urls: [url('/comments/t93ec3')] },
  { property: 'subreddit', operation: 'get_post', raw: { postId: 't93ec3', subreddit: 'rust' }, urls: [url('/r/rust/comments/t93ec3')] },
  { property: 'comment_sort', operation: 'get_post', raw: { postId: 't93ec3', comment_sort: 'new' }, urls: [url('/comments/t93ec3?sort=new')] },
  { property: 'comment_limit', operation: 'get_post', raw: { postId: 't93ec3', comment_limit: 1 }, urls: [url('/comments/t93ec3')] },

  // search_subreddits — two properties
  { property: 'query', operation: 'search_subreddits', raw: { query: 'web' }, urls: [url('/search?q=web&type=sr')] },
  { property: 'limit', operation: 'search_subreddits', raw: { query: 'web', limit: 2 }, urls: [url('/search?q=web&type=sr')] },

  // search_users — two properties
  { property: 'query', operation: 'search_users', raw: { query: 'spez' }, urls: [url('/search?q=spez&type=user')] },
  { property: 'limit', operation: 'search_users', raw: { query: 'spez', limit: 2 }, urls: [url('/search?q=spez&type=user')] },

  // get_subreddit_info — one property
  { property: 'subreddit', operation: 'get_subreddit_info', raw: { subreddit: 'webscraping' }, urls: [url('/r/webscraping/about/sidebar'), url('/r/webscraping/hot')] },

  // get_user — five properties
  { property: 'username', operation: 'get_user', raw: { username: 'spez' }, urls: [url('/user/spez')] },
  { property: 'listing', operation: 'get_user', raw: { username: 'spez', listing: 'comments' }, urls: [url('/user/spez/comments')] },
  { property: 'sort', operation: 'get_user', raw: { username: 'spez', sort: 'new' }, urls: [url('/user/spez?sort=new')] },
  { property: 't', operation: 'get_user', raw: { username: 'spez', sort: 'top', t: 'week' }, urls: [url('/user/spez?sort=top&t=week')] },
  { property: 'limit', operation: 'get_user', raw: { username: 'spez', limit: 3 }, urls: [url('/user/spez')] },

  // get_front_page — four properties
  { property: 'feed', operation: 'get_front_page', raw: { feed: 'all' }, urls: [url('/r/all')] },
  { property: 'sort', operation: 'get_front_page', raw: { sort: 'new' }, urls: [url('/new')] },
  { property: 't', operation: 'get_front_page', raw: { feed: 'all', sort: 'top', t: 'week' }, urls: [url('/r/all/top?t=week')] },
  { property: 'limit', operation: 'get_front_page', raw: { limit: 3 }, urls: [url('/')] },

  // search_comments — five properties
  { property: 'query', operation: 'search_comments', raw: { query: 'borrow' }, urls: [url('/search?q=borrow&type=comment&sort=relevance&limit=25')] },
  { property: 'subreddit', operation: 'search_comments', raw: { query: 'borrow', subreddit: 'rust' }, urls: [url('/r/rust/search?q=borrow&type=comment&restrict_sr=on&sort=relevance&limit=25')] },
  { property: 'sort', operation: 'search_comments', raw: { query: 'borrow', sort: 'new' }, urls: [url('/search?q=borrow&type=comment&sort=new&limit=25')] },
  { property: 't', operation: 'search_comments', raw: { query: 'borrow', t: 'month' }, urls: [url('/search?q=borrow&type=comment&sort=relevance&t=month&limit=25')] },
  { property: 'limit', operation: 'search_comments', raw: { query: 'borrow', limit: 3 }, urls: [url('/search?q=borrow&type=comment&sort=relevance&limit=3')] },

  // get_wiki_page — two properties
  { property: 'subreddit', operation: 'get_wiki_page', raw: { subreddit: 'rust' }, urls: [url('/r/rust/wiki/index')] },
  { property: 'page', operation: 'get_wiki_page', raw: { subreddit: 'rust', page: 'a/b' }, urls: [url('/r/rust/wiki/a/b')] },
];

function responseFor(outbound: string): Response {
  if (outbound.includes('/wiki') || outbound.includes('/about/sidebar')) {
    return new Response(WIKI, { status: 200, headers: { 'content-type': 'text/html' } });
  }
  if (outbound.includes('/comments/')) {
    return new Response(POST_DETAIL, { status: 200, headers: { 'content-type': 'text/html' } });
  }
  return new Response(LISTING, { status: 200, headers: { 'content-type': 'text/html' } });
}

const defaultKeys: Record<Operation, string[]> = {
  search_posts: ['sort', 'limit'],
  get_posts: ['sort', 'limit'],
  get_post: ['comment_limit'],
  search_subreddits: ['limit'],
  search_users: ['limit'],
  get_subreddit_info: [],
  get_user: ['listing', 'limit'],
  get_front_page: ['feed', 'sort', 'limit'],
  search_comments: ['sort', 'limit'],
  get_wiki_page: ['page'],
};

function expectedOwnKeys(row: Row): string[] {
  return [...new Set([...defaultKeys[row.operation], ...Object.keys(row.raw)])].sort();
}

describe('ten-operation forwarding recorder — 38 schema properties', () => {
  it('covers every property exactly once across the ten operations', () => {
    expect(rows).toHaveLength(38);
    expect(new Set(rows.map((row) => `${row.operation}.${row.property}`)).size).toBe(38);
    const counts = Object.fromEntries(
      Object.keys(schemasByOperation).map((operation) => [
        operation,
        rows.filter((row) => row.operation === operation).length,
      ])
    );
    expect(counts).toEqual({
      search_posts: 9,
      get_posts: 4,
      get_post: 4,
      search_subreddits: 2,
      search_users: 2,
      get_subreddit_info: 1,
      get_user: 5,
      get_front_page: 4,
      search_comments: 5,
      get_wiki_page: 2,
    });
  });

  it('passes the validated input to the operation and its result to the caller', async () => {
    const base = normalizeRedlibBase('http://redlib.test:8080');
    for (const row of rows) {
      const calls: string[] = [];
      const ctx: OperationContext = {
        base,
        publicBaseUrl: 'https://www.reddit.com',
        fetch: (async (outbound: string) => {
          calls.push(outbound);
          return responseFor(outbound);
        }) as never,
      };
      const expectedInput = schemasByOperation[row.operation].parse(row.raw) as Record<string, unknown>;
      const result = await runOperation(row.operation, expectedInput as never, ctx);
      expect(result).toBeDefined();
      // Validation produced own properties, including defaults; the exact key
      // set proves omitted optionals stay absent.
      expect(Object.keys(expectedInput).sort()).toEqual(expectedOwnKeys(row));
      expect(calls).toEqual(row.urls);
    }
  });
});

describe('RS-4 contract rows on the posts command', () => {
  let server: ReturnType<typeof createServer>;
  let origin: string;

  beforeAll(async () => {
    server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://fixture.invalid');
      const path = url.pathname;
      const type = url.searchParams.get('type');
      if (path === '/r/rust/about/sidebar') {
        response.writeHead(200, { 'content-type': 'text/html' }).end(fixture('subreddit-info.html'));
        return;
      }
      if (path === '/r/rust/wiki/index') {
        response.writeHead(200, { 'content-type': 'text/html' }).end(fixture('wiki-page.html'));
        return;
      }
      if (path === '/comments/t93ec3') {
        response.writeHead(200, { 'content-type': 'text/html' }).end(fixture('post-detail.html'));
        return;
      }
      if (path === '/user/spez') {
        response.writeHead(200, { 'content-type': 'text/html' }).end(fixture('user-overview.html'));
        return;
      }
      if (path === '/search') {
        const name =
          type === 'sr'
            ? 'subreddit-search.html'
            : type === 'user'
              ? 'user-search.html'
              : type === 'comment'
                ? 'comment-search-comments.html'
                : 'search-posts.html';
        response.writeHead(200, { 'content-type': 'text/html' }).end(fixture(name));
        return;
      }
      if (path === '/r/rust/hot' || path === '/r/rust/top') {
        response.writeHead(200, { 'content-type': 'text/html' }).end(fixture('sorted-posts.html'));
        return;
      }
      if (path === '/') {
        response.writeHead(200, { 'content-type': 'text/html' }).end(fixture('frontpage-popular.html'));
        return;
      }
      response.writeHead(404).end('not found');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  });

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

  async function invoke(argv: string[]) {
    const stdout = collector();
    const stderr = collector();
    const result = await runCli(argv, {
      registry: buildRegistry(),
      env: { REDLIB_URL: origin, REDLIB_PUBLIC_URL: 'https://www.reddit.com' },
      stdout: stdout.stream,
      stderr: stderr.stream,
    });
    return { ...result, stdout: stdout.text(), stderr: stderr.text() };
  }

  function expectHumanUsage(
    result: Awaited<ReturnType<typeof invoke>>,
    reason: string
  ) {
    expect(result.exitCode).toBe(2);
    expect(result.error_type).toBe('usage');
    expect(result.reason).toBe(reason);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(/^redlib: usage: .+\n$/);
  }

  function expectJsonUsage(
    result: Awaited<ReturnType<typeof invoke>>,
    reason: string
  ) {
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

  it('row 65: leading --json makes a bad option a JSON usage failure', async () => {
    expectJsonUsage(await invoke(['--json', 'posts', 'rust', '--bad']), 'unknown-option:--bad');
  });

  it('dispatches all ten commands through the one registry', async () => {
    const commands: Array<[string[], string]> = [
      [['search-posts', 'rust'], 'Results for "rust"'],
      [['posts', 'rust'], 'Results for r/rust'],
      [['post', 't93ec3'], 'Post: t93ec3'],
      [['search-subreddits', 'web'], 'Search results for "web"'],
      [['search-users', 'spez'], 'Search results for "spez"'],
      [['subreddit-info', 'rust'], 'Subreddit:'],
      [['user', 'spez'], 'User: spez'],
      [['front-page'], 'Front page'],
      [['search-comments', 'borrow'], 'Results for "borrow"'],
      [['wiki', 'rust'], 'Title: index'],
    ];
    for (const [argv, marker] of commands) {
      const result = await invoke(argv);
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toContain(marker);
    }
  });

  it('demonstrates positive --limit dependence for listings, searches and both user collections', async () => {
    const json = async (argv: string[]) => {
      const result = await invoke([...argv, '--json']);
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      return JSON.parse(result.stdout);
    };

    const posts = await json(['posts', 'rust']);
    const limitedPosts = await json(['posts', 'rust', '--limit=2']);
    expect(posts.resultCount).toBeGreaterThan(2);
    expect(limitedPosts.resultCount).toBe(2);
    expect(limitedPosts.posts).toEqual(posts.posts.slice(0, 2));

    const front = await json(['front-page']);
    const limitedFront = await json(['front-page', '--limit=2']);
    expect(front.resultCount).toBeGreaterThan(2);
    expect(limitedFront.resultCount).toBe(2);
    expect(limitedFront.posts).toEqual(front.posts.slice(0, 2));

    const subreddits = await json(['search-subreddits', 'web']);
    const limitedSubreddits = await json(['search-subreddits', 'web', '--limit=2']);
    expect(subreddits.resultCount).toBeGreaterThan(2);
    expect(limitedSubreddits.resultCount).toBe(2);
    expect(limitedSubreddits.subreddits).toEqual(subreddits.subreddits.slice(0, 2));

    const users = await json(['search-users', 'spez']);
    const limitedUsers = await json(['search-users', 'spez', '--limit=2']);
    expect(users.resultCount).toBeGreaterThan(2);
    expect(limitedUsers.resultCount).toBe(2);
    expect(limitedUsers.users).toEqual(users.users.slice(0, 2));

    const user = await json(['user', 'spez']);
    const limitedUser = await json(['user', 'spez', '--limit=2']);
    expect(user.postCount).toBeGreaterThan(2);
    expect(user.commentCount).toBeGreaterThan(2);
    expect(limitedUser.postCount).toBe(2);
    expect(limitedUser.commentCount).toBe(2);
    expect(limitedUser.posts).toEqual(user.posts.slice(0, 2));
    expect(limitedUser.comments).toEqual(user.comments.slice(0, 2));
  });

  it('row 66: trailing --json is still discovered after the bad option', async () => {
    expectJsonUsage(await invoke(['posts', 'rust', '--bad', '--json']), 'unknown-option:--bad');
  });

  it('row 70: a wrong-command value flag consumes its candidate and stays human', async () => {
    expectHumanUsage(
      await invoke(['posts', 'rust', '--flair', '--json']),
      'inapplicable-option:--flair'
    );
  });

  it('row 71: a value flag cannot take an option-looking candidate after --', async () => {
    expectHumanUsage(
      await invoke(['posts', 'rust', '--limit', '--', '--json']),
      'missing-value:--limit'
    );
  });

  it('row 72: Boolean = stays a usage failure', async () => {
    expectHumanUsage(await invoke(['posts', 'rust', '--json=true']), 'boolean-value:--json');
  });

  it('row 73: limit=0 succeeds with an explicit empty collection', async () => {
    const result = await invoke(['posts', 'rust', '--limit=0', '--json']);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    const document = JSON.parse(result.stdout);
    expect(document.subreddit).toBe('rust');
    expect(document.sort).toBe('hot');
    expect(document.resultCount).toBe(0);
    expect(document.posts).toEqual([]);
  });

  it('row 74: help wins after an inapplicable value is supplied', async () => {
    const result = await invoke(['posts', '--help', '--limit=wrong']);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('Usage: redlib posts');
  });

  it('row 75: help still validates flag applicability', async () => {
    expectHumanUsage(
      await invoke(['posts', '--help', '--self-post-only']),
      'inapplicable-option:--self-post-only'
    );
  });

  it('row 14: repeated --json is accepted once and both runs are identical JSON', async () => {
    const first = await invoke(['posts', 'rust', '--json', '--json']);
    const second = await invoke(['posts', 'rust', '--json', '--json']);
    expect(first.exitCode).toBe(0);
    expect(first.stderr).toBe('');
    expect(second.exitCode).toBe(0);
    expect(second.stdout).toBe(first.stdout);
    const document = JSON.parse(first.stdout);
    expect(document.resultCount).toBeGreaterThan(0);
    expect(document.posts[0].subreddit).toBe('rust');
  });
});
