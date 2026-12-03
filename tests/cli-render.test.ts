import {
  escapeDiagnostic,
  escapeRecordField,
  renderCommentSearch,
  renderFrontPageResult,
  renderPostDetails,
  renderPostSearch,
  renderPostsResult,
  renderSubredditInfoResult,
  renderSubredditSearchResult,
  renderUserResult,
  renderUserSearchResult,
  renderWikiResult,
} from '../src/cli/render.js';
import {
  parseCommentSearch,
  parsePostDetails,
  parsePostList,
  parseSubredditSearch,
  parseUserProfile,
  parseUserSearch,
  parseWikiPage,
} from '../src/parsers.js';
import type { SearchCommentsResult, SearchPostsResult } from '../src/operations/posts.js';
import type { GetFrontPageResult, GetPostsResult } from '../src/operations/posts.js';
import type {
  GetWikiPageResult,
  SearchSubredditsResult,
} from '../src/operations/community.js';
import type { GetUserResult, SearchUsersResult } from '../src/operations/user.js';
import type { GetPostResult } from '../src/operations/post.js';
import { runOperation } from '../src/operations/index.js';
import type { OperationContext } from '../src/operations/types.js';
import { normalizeRedlibBase } from '../src/request.js';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf-8');

/** Human rendering: identity/order, optional fields, hidden vs unknown, empty. */

const postBase = {
  id: 'abc123',
  title: 'A title',
  subreddit: 'rust',
  author: 'u/ferris',
  commentCount: 7,
};

describe('post rendering', () => {
  it('renders identity, metadata and present optional fields in order', () => {
    const result: SearchPostsResult = {
      query: 'rust',
      sort: 'top',
      timeFilter: 'week',
      resultCount: 1,
      posts: [
        {
          ...postBase,
          score: 42,
          permalink: 'https://www.reddit.com/r/rust/comments/abc123/a_title/',
          flair: { text: 'Discussion', text_color: 'white', bg_color: '#000', emoji_urls: [], filter_url: 'https://x/' },
          created_utc: 'Jul 27 2026, 23:28:02 UTC',
          created_relative: '0m ago',
          stickied: true,
          post_type: 'self',
          external_url: 'https://example.test/story',
          thumbnail_url: 'https://example.test/thumb.png',
        },
      ],
    };

    const text = renderPostSearch(result);
    expect(text).toContain('Results for "rust" (sort: top, time: week): 1 post');
    expect(text).toContain('1. abc123 — A title');
    expect(text).toContain('r/rust · u/ferris · score 42 · 7 comments');
    expect(text).toContain('flair: Discussion');
    expect(text).toContain('type: self · stickied');
    expect(text).toContain('created: Jul 27 2026, 23:28:02 UTC (0m ago)');
    expect(text).toContain('external: https://example.test/story');
    expect(text).toContain('thumbnail: https://example.test/thumb.png');
  });

  it('distinguishes a hidden score from an unknown score', () => {
    const result: SearchPostsResult = {
      query: 'x',
      sort: 'relevance',
      resultCount: 2,
      posts: [
        { ...postBase, id: 'hidden1', title: 'Hidden', score: null, score_hidden: true },
        { ...postBase, id: 'unknown1', title: 'Unknown', score: null },
      ],
    };
    const text = renderPostSearch(result);
    expect(text).toContain('score hidden');
    expect(text).toContain('score unknown');
  });

  it('states an explicit empty result', () => {
    const text = renderPostSearch({ query: 'none', sort: 'relevance', resultCount: 0, posts: [] });
    expect(text).toContain('No posts returned.');
  });
});

describe('comment rendering', () => {
  it('renders complete text, links and media without inventing fields', () => {
    const result: SearchCommentsResult = {
      query: 'borrow',
      sort: 'relevance',
      resultCount: 1,
      comments: [
        {
          author: 'u/ferris_fan',
          score: 94,
          text: 'Line one\nLine two',
          linkTitle: 'Borrow checker tales',
          permalink: 'https://www.reddit.com/r/rust/comments/1abc23/borrow_checker_tales/kk91x2z/',
          parent_permalink: 'https://www.reddit.com/r/rust/comments/1abc23/',
          subreddit: 'rust',
          created_utc: 'Jul 27 2026, 23:28:02 UTC',
          created_relative: '2h ago',
          media: [{ type: 'image', url: 'https://example.test/pic.png' }],
        },
      ],
    };

    const text = renderCommentSearch(result);
    expect(text).toContain('Results for "borrow" (sort: relevance): 1 comment');
    expect(text).toContain('1. u/ferris_fan · score 94 · r/rust');
    expect(text).toContain('Line one');
    expect(text).toContain('Line two');
    expect(text).toContain('post: Borrow checker tales');
    expect(text).toContain('parent: https://www.reddit.com/r/rust/comments/1abc23/');
    expect(text).toContain('media: image https://example.test/pic.png');

    const parsed = parseCommentSearch(
      fixture('comment-search-comments.html'),
      'http://redlib.test:8080',
      'https://www.reddit.com'
    );
    const fixtureText = renderCommentSearch({
      query: 'fixture',
      sort: 'relevance',
      resultCount: parsed.length,
      comments: parsed,
    });
    expect(fixtureText).toContain('r/rust');
    expect(fixtureText).not.toContain('r/r/');
  });

  it('does not infer absent links or descriptions', () => {
    const text = renderCommentSearch({
      query: 'x',
      sort: 'relevance',
      resultCount: 1,
      comments: [{ author: 'u/a', score: null, text: 'body' }],
    });
    expect(text).toContain('score unknown');
    expect(text).not.toContain('parent:');
    expect(text).not.toContain('post:');
  });

  it('states an explicit empty result', () => {
    expect(
      renderCommentSearch({ query: 'none', sort: 'relevance', resultCount: 0, comments: [] })
    ).toContain('No comments returned.');
  });
});

describe('post detail rendering', () => {
  function comment(overrides: Partial<GetPostResult['comments'][number]> = {}) {
    return {
      id: 'c1',
      author: 'u/root',
      text: 'root text',
      score: 5,
      author_is_op: true,
      depth: 0,
      ...overrides,
    };
  }

  it('renders identity, page/returned comment counts, full body and nested replies', () => {
    const result: GetPostResult = {
      id: 'abc123',
      title: 'A post',
      author: 'u/ferris',
      subreddit: 'rust',
      score: 42,
      body: 'line one\nline two',
      commentCount: 7,
      permalink: 'https://www.reddit.com/r/rust/comments/abc123/a_post/',
      post_type: 'self',
      nsfw: true,
      comments: [
        comment({
          replies: [
            comment({
              id: 'c2',
              author: 'u/reply',
              text: 'reply text',
              score: null,
              author_is_op: false,
              depth: 1,
              replies: [
                comment({
                  id: 'c3',
                  author: 'u/deep',
                  text: 'deep text',
                  score: 1,
                  author_is_op: false,
                  depth: 2,
                }),
              ],
            }),
          ],
        }),
      ],
    };

    const text = renderPostDetails(result);
    const lines = text.split('\n');
    expect(text).toContain('Post: abc123 — A post');
    expect(
      renderPostDetails({ ...result, id: 'abc\u0001123', title: 'A\u0002post' }).split('\n')[0]
    ).toBe('Post: abc\\u0001123 — A\\u0002post');
    expect(text).toContain('7 comments on page · 1 top-level comment returned');
    expect(text).toContain('line one');
    expect(text).toContain('line two');
    expect(lines.find((line) => /^1\. u\/root/.test(line))).toContain('· OP');
    expect(lines.find((line) => /^ {2}1\. u\/reply/.test(line))).toContain('score unknown');
    expect(lines.find((line) => /^ {4}1\. u\/deep/.test(line))).toBeDefined();
  });

  it('renders the nested-comments fixture with two spaces per depth', () => {
    const details = parsePostDetails(
      fixture('post-detail-nested-comments.html'),
      100,
      'http://127.0.0.1:8080',
      'http://127.0.0.1:8080'
    );
    const lines = renderPostDetails(details).split('\n');
    expect(lines[0]).toBe(
      `Post: ${escapeRecordField(details.id!)} — ${escapeRecordField(details.title)}`
    );
    expect(lines.find((line) => /^1\. u\/poster/.test(line))).toBeDefined();
    expect(lines.find((line) => /^ {2}1\. u\/replier1/.test(line))).toBeDefined();
    expect(lines.find((line) => /^ {4}1\. u\/poster/.test(line))).toBeDefined();
    expect(renderPostDetails(details)).toContain('3 top-level comments returned');
    expect(renderPostDetails(details)).toContain(`r/${details.subreddit}`);
    expect(renderPostDetails(details)).not.toContain('r/r/');
  });

  it('renders post and comment media URLs from their fixtures', () => {
    const post = parsePostDetails(
      fixture('post-detail-media.html'),
      100,
      'http://127.0.0.1:8080',
      'http://127.0.0.1:8080'
    );
    expect(renderPostDetails(post)).toMatch(/^media: \w+ http:\/\/127\.0\.0\.1:8080\//m);

    const comments = parsePostDetails(
      fixture('comment-with-image.html'),
      100,
      'http://127.0.0.1:8080',
      'http://127.0.0.1:8080'
    );
    expect(renderPostDetails(comments)).toContain('media: image http://127.0.0.1:8080/preview/');
  });

  it('states an explicit empty comment result', () => {
    const result: GetPostResult = {
      id: 'abc123',
      title: 'A post',
      author: 'u/a',
      subreddit: 'test',
      score: null,
      body: '',
      commentCount: 0,
      comments: [],
    };
    expect(renderPostDetails(result)).toContain('No comments returned.');
  });
});

describe('RS-4 renderers', () => {
  const parsePosts = (name: string) =>
    parsePostList(fixture(name), 'http://redlib.test:8080', 'https://www.reddit.com');
  const parseUsers = (name: string) =>
    parseUserSearch(fixture(name), 'https://www.reddit.com');
  const parseProfile = (name: string) =>
    parseUserProfile(fixture(name), 'http://redlib.test:8080', 'https://www.reddit.com');

  it('renders a subreddit listing in order with sort/time metadata', () => {
    const posts = parsePosts('sorted-posts.html').slice(0, 2);
    const result: GetPostsResult = {
      subreddit: 'rust',
      sort: 'top',
      timeFilter: 'week',
      resultCount: posts.length,
      posts,
    };
    const text = renderPostsResult(result);
    expect(text).toContain('Results for r/rust (sort: top, time: week): 2 posts');
    expect(text).toContain('r/rust');
    expect(text).not.toContain('r/r/');
    expect(text.indexOf('1v7h4bb')).toBeLessThan(text.indexOf('1v2plbn'));
    expect(text).toContain('What are the best human written Rust codebases to learn from?');
    expect(text).toContain('Syn 3.0.0 released');
  });

  it('renders both front-page feeds in upstream order', () => {
    const popular = parsePosts('frontpage-popular.html').slice(0, 2);
    const all = parsePosts('frontpage-all.html').slice(0, 2);
    const popularText = renderFrontPageResult({
      feed: 'popular',
      sort: 'hot',
      resultCount: popular.length,
      posts: popular,
    });
    expect(popularText).toContain('Front page (feed: popular, sort: hot): 2 posts');
    expect(popularText.indexOf('1v81pht')).toBeLessThan(popularText.indexOf('1v8g414'));

    const allText = renderFrontPageResult({
      feed: 'all',
      sort: 'new',
      resultCount: all.length,
      posts: all,
    });
    expect(allText).toContain('Front page (feed: all, sort: new): 2 posts');
    expect(allText).not.toContain('r/r/');
    expect(allText.indexOf('1v8g414')).toBeLessThan(allText.indexOf('1v8cch5'));
  });

  it('renders subreddit search matches with subscribers and descriptions in order', () => {
    const subreddits = parseSubredditSearch(fixture('subreddit-search.html'));
    const result: SearchSubredditsResult = {
      query: 'python',
      resultCount: subreddits.length,
      subreddits,
    };
    const text = renderSubredditSearchResult(result);
    expect(text).toContain('Search results for "python": 3 subreddits');
    expect(text).toContain('r/Python');
    expect(text).not.toContain('r/r/');
    expect(text.indexOf('r/Python')).toBeLessThan(text.indexOf('r/PythonLearning'));
    expect(text.indexOf('r/PythonLearning')).toBeLessThan(text.indexOf('r/PythonJobs'));
    expect(text).toContain('1.5m Members');
    expect(text).toContain('The largest Python community for Reddit!');
  });

  it('renders both user-search page shapes in order', () => {
    const users = parseUsers('user-search.html');
    const result: SearchUsersResult = { query: 'test', resultCount: users.length, users };
    const text = renderUserSearchResult(result);
    expect(text).toContain('Search results for "test": 4 users');
    expect(text.indexOf('testuser1')).toBeLessThan(text.indexOf('test_dev'));
    expect(text).toContain('Just a test user who loves testing things.');
    expect(text).toContain('TestBot42');

    const cards = parseUsers('people-search-cards.html');
    const cardsText = renderUserSearchResult({
      query: 'rust',
      resultCount: cards.length,
      users: cards,
    });
    expect(cardsText.indexOf('Alice_99')).toBeLessThan(cardsText.indexOf('Bob-42'));
  });

  it('renders the actual merged subreddit-info result, titles and every rule in order', async () => {
    const requests: string[] = [];
    const context: OperationContext = {
      base: normalizeRedlibBase('http://redlib.test:8080'),
      publicBaseUrl: 'https://www.reddit.com',
      fetch: (async (url: string) => {
        requests.push(url);
        const body = url.includes('/about/sidebar')
          ? fixture('subreddit-info.html')
          : fixture('subreddit-main.html');
        return new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
      }) as never,
    };
    const result = await runOperation('get_subreddit_info', { subreddit: 'rust' }, context);

    expect(requests).toEqual([
      'http://redlib.test:8080/r/rust/about/sidebar',
      'http://redlib.test:8080/r/rust/hot',
    ]);
    expect(Object.keys(result)).toEqual([
      'icon_url',
      'display_title',
      'name',
      'description_short',
      'subscribers',
      'subscribers_exact',
      'active_users',
      'active_users_exact',
      'title',
      'description',
      'rules',
    ]);
    expect(result.title).toBe('rust');
    expect(result.display_title).toBe('The Rust Programming Language');
    expect(result.description?.trim()).not.toBe('');
    expect(result.description_short?.trim()).not.toBe('');

    const text = renderSubredditInfoResult(result);
    expect(text).toContain('Subreddit: The Rust Programming Language');
    expect(text).toContain('name: r/rust');
    expect(text).toContain('title: rust');
    expect(text).toContain('display title: The Rust Programming Language');
    expect(text).toContain('subscribers: 415.5k');
    expect(text).toContain('subscribers (exact): 415519');
    expect(text).toContain('Description:');
    expect(text).toContain('A place for all things related to the Rust programming language');
    expect(text).toContain('Short description:');
    expect(text).toContain('Rules:');
    const rules = [
      'Observe our code of conduct',
      'Submissions must be on-topic',
      'Constructive criticism only',
      'Keep things in perspective',
      'No endless relitigation',
      'No low-effort content',
    ];
    for (let index = 1; index < rules.length; index += 1) {
      expect(text.indexOf(rules[index - 1])).toBeLessThan(text.indexOf(rules[index]));
    }

    const withoutTitles = { ...result, title: undefined, display_title: undefined };
    const unprefixed = renderSubredditInfoResult({ ...withoutTitles, name: 'rust' });
    expect(unprefixed).toContain('Subreddit: r/rust');
    const prefixed = renderSubredditInfoResult({ ...withoutTitles, name: 'r/rust' });
    expect(prefixed).toContain('Subreddit: r/rust');
    expect(prefixed).not.toContain('r/r/rust');
  });

  it('renders independently limited posts/comments and explicit empty sections', () => {
    const profile = parseProfile('user-overview.html');
    const overview: GetUserResult = {
      username: profile.username,
      ...(profile.karma ? { karma: profile.karma } : {}),
      ...(profile.cake_day ? { cake_day: profile.cake_day } : {}),
      ...(profile.description ? { description: profile.description } : {}),
      listing: 'overview',
      postCount: 2,
      commentCount: 2,
      posts: profile.posts.slice(0, 2),
      comments: profile.comments.slice(0, 2),
    };
    const text = renderUserResult(overview);
    expect(text).toContain('User: spez');
    expect(text).toContain('karma: 940207');
    expect(text).toContain("cake day: Jun 06 '05");
    expect(text).toContain('Posts (2 returned):');
    expect(text).toContain('Comments (2 returned):');
    expect(text).toContain('r/spez');
    expect(text).not.toContain('r/r/');
    expect(text.indexOf('1u7hraf')).toBeLessThan(text.indexOf('21 years of Reddit'));

    const commentsProfile = parseProfile('user-comments.html');
    const commentsOnly: GetUserResult = {
      username: commentsProfile.username,
      listing: 'comments',
      postCount: 0,
      commentCount: 2,
      posts: [],
      comments: commentsProfile.comments.slice(0, 2),
    };
    expect(renderUserResult(commentsOnly)).toContain('No posts returned.');

    const submittedProfile = parseProfile('user-submitted.html');
    const postsOnly: GetUserResult = {
      username: submittedProfile.username,
      listing: 'submitted',
      postCount: 2,
      commentCount: 0,
      posts: submittedProfile.posts.slice(0, 2),
      comments: [],
    };
    expect(renderUserResult(postsOnly)).toContain('No comments returned.');
  });

  it('renders wiki content and states an explicit empty content line', () => {
    const page = parseWikiPage(fixture('wiki-page.html'));
    const result: GetWikiPageResult = page;
    const text = renderWikiResult(result);
    expect(text).toContain('Title: index');
    expect(text).toContain('Welcome to the PF Wiki');
    expect(text).toContain('Prime Directive: How to Handle $');
    expect(renderWikiResult({ title: 'empty', content: '' })).toContain(
      'No wiki content returned.'
    );
  });

  it('states explicit empty result lines for each collection family', () => {
    expect(
      renderSubredditSearchResult({ query: 'none', resultCount: 0, subreddits: [] })
    ).toContain('No subreddits returned.');
    expect(renderUserSearchResult({ query: 'none', resultCount: 0, users: [] })).toContain(
      'No users returned.'
    );
    expect(
      renderFrontPageResult({ feed: 'popular', sort: 'hot', resultCount: 0, posts: [] })
    ).toContain('No posts returned.');
  });
});

describe('escaping', () => {
  it('keeps LF and tab in record fields but escapes other controls', () => {
    expect(escapeRecordField('a\nb\tc\u0000d\u009fe')).toBe('a\nb\tc\\u0000d\\u009Fe');
    // CR and CRLF: CR is a C0 control that must escape; LF stays raw.
    expect(escapeRecordField('a\rb\r\nc')).toBe('a\\u000Db\\u000D\nc');
  });

  it('escapes every control in diagnostics so they stay one line', () => {
    expect(escapeDiagnostic('a\nb\tc\u0000d\u009fe')).toBe(
      'a\\u000Ab\\u0009c\\u0000d\\u009Fe'
    );
  });
});
