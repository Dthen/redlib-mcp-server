import { z } from "zod";

/**
 * Shared operation schemas — the single owner of every input default, enum,
 * description and key order. MCP registers these same objects (the SDK
 * validates with them before dispatch); the native CLI parses with them
 * directly. Nothing here may read configuration or perform I/O.
 */

/**
 * Advertised result/comment limits are nonnegative integers, including zero.
 * `min(0)` + `multipleOf(1)` is the uncapped integer domain: it projects to
 * `{type: "number", minimum: 0, multipleOf: 1}` in the compiled tools/list
 * schema (visible to clients) and accepts large finite integers such as 1e30.
 * `.int()` is deliberately NOT used: Zod's convenience helper also advertises
 * `maximum: Number.MAX_SAFE_INTEGER`, which the contract forbids.
 */
function limitSchema(description: string, defaultValue = 25) {
  return z
    .number()
    .min(0)
    .multipleOf(1)
    .optional()
    .default(defaultValue)
    .describe(description);
}

/** `search_posts` — Reddit post search via Redlib. */
export const searchPostsSchema = z.object({
  query: z.string().describe("Search query"),
  subreddit: z.string().optional().describe("Limit search to a specific subreddit (optional)"),
  sort: z.enum(["relevance", "hot", "top", "new", "comments"]).optional().default("relevance").describe("Sort order (default: relevance)"),
  t: z.enum(["hour", "day", "week", "month", "year", "all"]).optional().describe("Time filter (applies to all sort modes)"),
  limit: limitSchema("Maximum number of results to return (nonnegative integer, default: 25)"),
  flair: z.string().optional().describe("Filter by flair name (e.g. 'discussion')"),
  author: z.string().optional().describe("Filter by author username (e.g. 'spez')"),
  selftext: z.string().optional().describe("Search within post body text"),
  self_post_only: z.boolean().optional().describe("Only return self/text posts (no links)"),
});

/** `get_posts` — subreddit listing. */
export const getPostsSchema = z.object({
  subreddit: z.string().describe("Subreddit name (without r/)"),
  sort: z.enum(["hot", "new", "top", "rising", "controversial"]).optional().default("hot").describe("Sort mode (default: hot)"),
  t: z.enum(["hour", "day", "week", "month", "year", "all"]).optional().describe("Time filter (only applies when sort is top or controversial)"),
  limit: limitSchema("Maximum number of posts to return (nonnegative integer, default: 25)"),
});

/** `get_post` — one post plus its comments. */
export const getPostSchema = z.object({
  postId: z.string().min(1).describe("Reddit post ID, permalink URL, or share reference (s/<token> or r/<sub>/s/<token>)"),
  subreddit: z.string().optional().describe("Optional scope hint for bare IDs and share fragments (subreddit or username). Scoped paths and URLs ignore it."),
  comment_sort: z.enum(["confidence", "top", "new", "controversial", "old"]).optional().describe("Comment sort order (optional, Redlib default is confidence)"),
  comment_limit: limitSchema("Maximum number of comments to return (nonnegative integer, default: 10)", 10),
});

/** `search_subreddits` — subreddit search. */
export const searchSubredditsSchema = z.object({
  query: z.string().describe("Search query for subreddits"),
  limit: limitSchema("Maximum number of results to return (nonnegative integer, default: 25)"),
});

/** `search_users` — user search. */
export const searchUsersSchema = z.object({
  query: z.string().describe("Search query for users"),
  limit: limitSchema("Maximum number of results to return (nonnegative integer, default: 25)"),
});

/** `get_subreddit_info` — sidebar/main metadata merge. */
export const getSubredditInfoSchema = z.object({
  subreddit: z.string().describe("Subreddit name (without r/)"),
});

/** `get_user` — profile plus independently limited collections. */
export const getUserSchema = z.object({
  username: z.string().describe("Reddit username (without u/)"),
  listing: z.enum(["overview", "submitted", "comments"]).optional().default("overview").describe("Content listing type (default: overview)"),
  sort: z.enum(["hot", "new", "top", "controversial"]).optional().describe("Sort order (optional)"),
  t: z.enum(["hour", "day", "week", "month", "year", "all"]).optional().describe("Time filter (only applies when sort is top or controversial)"),
  limit: limitSchema("Maximum number of posts/comments to return (nonnegative integer, default: 25)"),
});

/** `get_front_page` — popular or r/all. */
export const getFrontPageSchema = z.object({
  feed: z.enum(["popular", "all"]).optional().default("popular").describe("Feed type: popular (default Reddit front page) or all (r/all)"),
  sort: z.enum(["hot", "new", "top", "rising", "controversial"]).optional().default("hot").describe("Sort mode (default: hot)"),
  t: z.enum(["hour", "day", "week", "month", "year", "all"]).optional().describe("Time filter (only applies when sort is top or controversial)"),
  limit: limitSchema("Maximum number of posts to return (nonnegative integer, default: 25)"),
});

/** `search_comments` — comment search. */
export const searchCommentsSchema = z.object({
  query: z.string().describe("Search query for comments"),
  subreddit: z.string().optional().describe("Limit search to a specific subreddit (optional)"),
  sort: z.enum(["relevance", "top", "new"]).optional().default("relevance").describe("Sort order (relevance, top, new; default: relevance)"),
  t: z.enum(["hour", "day", "week", "month", "year", "all"]).optional().describe("Time filter (applies to all sort modes)"),
  limit: limitSchema("Maximum number of results to return (nonnegative integer, default: 25)"),
});

/** `get_wiki_page` — subreddit wiki content. */
export const getWikiPageSchema = z.object({
  subreddit: z.string().describe("Subreddit name (without r/)"),
  page: z.string().optional().default("index").describe("Wiki page name (default: index)"),
});

export type SearchPostsInput = z.infer<typeof searchPostsSchema>;
export type GetPostsInput = z.infer<typeof getPostsSchema>;
export type GetPostInput = z.infer<typeof getPostSchema>;
export type SearchSubredditsInput = z.infer<typeof searchSubredditsSchema>;
export type SearchUsersInput = z.infer<typeof searchUsersSchema>;
export type GetSubredditInfoInput = z.infer<typeof getSubredditInfoSchema>;
export type GetUserInput = z.infer<typeof getUserSchema>;
export type GetFrontPageInput = z.infer<typeof getFrontPageSchema>;
export type SearchCommentsInput = z.infer<typeof searchCommentsSchema>;
export type GetWikiPageInput = z.infer<typeof getWikiPageSchema>;
