import { parseCommentSearch, parsePostList } from "../parsers.js";
import type { CommentSearchItem, PostListItem } from "../parsers.js";
import { encodeSubredditName, fetchRedlibHtml, redlibUrl, withQuery } from "../request.js";
import { tagOperationError } from "../errors.js";
import type {
  GetFrontPageInput,
  GetPostsInput,
  SearchCommentsInput,
  SearchPostsInput,
} from "../schemas.js";
import type { OperationContext } from "./types.js";

/** Plain successful result families — no MCP envelope, prefix or serialisation. */

export interface SearchPostsResult {
  query: string;
  sort: NonNullable<SearchPostsInput["sort"]>;
  timeFilter?: NonNullable<SearchPostsInput["t"]>;
  resultCount: number;
  posts: PostListItem[];
}

export interface SearchCommentsResult {
  query: string;
  sort: NonNullable<SearchCommentsInput["sort"]>;
  timeFilter?: NonNullable<SearchCommentsInput["t"]>;
  resultCount: number;
  comments: CommentSearchItem[];
}

export interface GetPostsResult {
  subreddit: string;
  sort: NonNullable<GetPostsInput["sort"]>;
  timeFilter?: NonNullable<GetPostsInput["t"]>;
  resultCount: number;
  posts: PostListItem[];
}

export interface GetFrontPageResult {
  feed: NonNullable<GetFrontPageInput["feed"]>;
  sort: NonNullable<GetFrontPageInput["sort"]>;
  timeFilter?: NonNullable<GetFrontPageInput["t"]>;
  resultCount: number;
  posts: PostListItem[];
}

/** Tag exceptions escaping the existing, unchanged HTML parsers. */
function atParserBoundary<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    throw tagOperationError(error, "parse");
  }
}

/**
 * `search_posts` — URL construction, advanced filter operators, `t` handling
 * and the client-side limit move verbatim from the baseline handler.
 */
export async function searchPosts(
  input: SearchPostsInput,
  ctx: OperationContext
): Promise<SearchPostsResult> {
  try {
    const params = new URLSearchParams();

    // Build query with advanced search operators
    let q = input.query;
    if (input.flair) q = `flair_name:"${input.flair}" ${q}`;
    if (input.author) q = `author:${input.author} ${q}`;
    if (input.selftext) q = `selftext:${input.selftext} ${q}`;
    if (input.self_post_only) q = `self:yes ${q}`;
    params.set("q", q.trim());

    // For global search, include type=link to get post results
    if (!input.subreddit) {
      params.set("type", "link");
    } else {
      // Restrict search to the specified subreddit
      params.set("restrict_sr", "on");
    }
    if (input.sort) params.set("sort", input.sort);
    if (input.t) params.set("t", input.t);
    if (input.limit) params.set("limit", String(input.limit));

    const url = input.subreddit
      ? withQuery(redlibUrl(ctx.base, "r", encodeSubredditName(input.subreddit), "search"), params)
      : withQuery(redlibUrl(ctx.base, "search"), params);

    // Pass the operation context WHOLE; never rebuild a subset.
    const html = await fetchRedlibHtml(ctx, { url, kind: "listing" });
    const results = atParserBoundary(() => parsePostList(html, ctx.base.url, ctx.publicBaseUrl));

    // Apply client-side limit since Redlib may ignore the query param
    const limited = results.slice(0, input.limit);

    return {
      query: input.query,
      sort: input.sort || "relevance",
      ...(input.t ? { timeFilter: input.t } : {}),
      resultCount: limited.length,
      posts: limited,
    };
  } catch (error) {
    throw tagOperationError(error);
  }
}

/**
 * `search_comments` — the comment tab's own route/params and comment parser.
 */
export async function searchComments(
  input: SearchCommentsInput,
  ctx: OperationContext
): Promise<SearchCommentsResult> {
  try {
    const params = new URLSearchParams();
    params.set("q", input.query);
    params.set("type", "comment");
    if (input.subreddit) params.set("restrict_sr", "on");
    if (input.sort) params.set("sort", input.sort);
    if (input.t) params.set("t", input.t);
    if (input.limit) params.set("limit", String(input.limit));

    const url = input.subreddit
      ? withQuery(redlibUrl(ctx.base, "r", encodeSubredditName(input.subreddit), "search"), params)
      : withQuery(redlibUrl(ctx.base, "search"), params);

    // Pass the operation context WHOLE; never rebuild a subset.
    const html = await fetchRedlibHtml(ctx, { url, kind: "listing" });
    // Comment search results are .comment.user-comment elements (the post
    // template above is not used on the comment tab).
    const results = atParserBoundary(() => parseCommentSearch(html, ctx.base.url, ctx.publicBaseUrl));

    // Apply client-side limit
    const limited = results.slice(0, input.limit);

    return {
      query: input.query,
      sort: input.sort || "relevance",
      ...(input.t ? { timeFilter: input.t } : {}),
      resultCount: limited.length,
      comments: limited,
    };
  } catch (error) {
    throw tagOperationError(error);
  }
}

/** `get_posts` — a subreddit listing with the baseline `t` applicability rule. */
export async function getPosts(
  input: GetPostsInput,
  ctx: OperationContext
): Promise<GetPostsResult> {
  try {
    const params = new URLSearchParams();
    // t (time filter) only applies to top and controversial
    if (input.t && (input.sort === "top" || input.sort === "controversial")) {
      params.set("t", input.t);
    }

    const url = withQuery(redlibUrl(ctx.base, "r", encodeSubredditName(input.subreddit), input.sort!), params);
    const html = await fetchRedlibHtml(ctx, { url, kind: "listing" });
    const results = atParserBoundary(() => parsePostList(html, ctx.base.url, ctx.publicBaseUrl));

    // Apply client-side limit since Redlib may ignore the query param
    const limited = results.slice(0, input.limit);

    return {
      subreddit: input.subreddit,
      sort: input.sort || "hot",
      ...(input.t ? { timeFilter: input.t } : {}),
      resultCount: limited.length,
      posts: limited,
    };
  } catch (error) {
    throw tagOperationError(error);
  }
}

/** `get_front_page` — popular home or r/all, with the baseline sort/t URLs. */
export async function getFrontPage(
  input: GetFrontPageInput,
  ctx: OperationContext
): Promise<GetFrontPageResult> {
  try {
    const params = new URLSearchParams();
    if (input.t && (input.sort === "top" || input.sort === "controversial")) {
      params.set("t", input.t);
    }

    const url = input.feed === "all"
      ? input.sort === "hot"
        ? withQuery(redlibUrl(ctx.base, "r", "all"), params)
        : withQuery(redlibUrl(ctx.base, "r", "all", input.sort!), params)
      : input.sort === "hot"
        ? withQuery(redlibUrl(ctx.base), params)
        : withQuery(redlibUrl(ctx.base, input.sort!), params);

    const html = await fetchRedlibHtml(ctx, { url, kind: "listing" });
    const results = atParserBoundary(() => parsePostList(html, ctx.base.url, ctx.publicBaseUrl));

    // Apply client-side limit
    const limited = results.slice(0, input.limit);

    return {
      feed: input.feed || "popular",
      sort: input.sort || "hot",
      ...(input.t ? { timeFilter: input.t } : {}),
      resultCount: limited.length,
      posts: limited,
    };
  } catch (error) {
    throw tagOperationError(error);
  }
}
