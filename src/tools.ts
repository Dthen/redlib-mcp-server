import { McpServer } from "@modelcontextprotocol/server";
import { normalizeRedlibBase } from "./request.js";
import type { FetchLike, RedlibLimits } from "./request.js";
import {
  getFrontPageSchema,
  getPostSchema,
  getPostsSchema,
  getSubredditInfoSchema,
  getUserSchema,
  getWikiPageSchema,
  searchCommentsSchema,
  searchPostsSchema,
  searchSubredditsSchema,
  searchUsersSchema,
} from "./schemas.js";
import { runOperation } from "./operations/index.js";
import type { OperationContext } from "./operations/types.js";

/** Test-only injection seam (never exposed as tool input or environment knobs). */
export interface ToolRuntime {
  baseUrl?: string;
  publicBaseUrl?: string;
  fetch?: FetchLike;
  limits?: Partial<RedlibLimits>;
}

/**
 * Registers all Redlib MCP tools on the given server instance.
 */
export function registerTools(server: McpServer, runtime: ToolRuntime = {}): void {
  // Normalise the configured base ONCE for every tool in this registration.
  const base = normalizeRedlibBase(runtime.baseUrl ?? process.env.REDLIB_URL ?? "http://localhost:8080");
  // Public base for permalinks / navigation links (the private instance URLs are useless to consumers)
  const REDLIB_PUBLIC_URL = (runtime.publicBaseUrl ?? process.env.REDLIB_PUBLIC_URL ?? "https://www.reddit.com").replace(/\/+$/, "");
  const context: OperationContext = { base, publicBaseUrl: REDLIB_PUBLIC_URL, fetch: runtime.fetch, limits: runtime.limits };

  // Tool 1: Search Reddit posts via Redlib
  server.registerTool(
    "search_posts",
    {
      title: "Search Posts",
      description: "Search Reddit posts using your private Redlib instance. Supports sort order, time filter, and advanced filters (flair, author, selftext, self_post_only). Returns post IDs for follow-up with get_post.",
      inputSchema: searchPostsSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await runOperation("search_posts", input, context);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(result, null, 2),
          }],
        };
      } catch (error) {
        return {
          content: [{
            type: "text",
            text: `Error searching Reddit: ${error instanceof Error ? error.message : String(error)}`,
          }],
          isError: true,
        };
      }
    }
  );

  // Tool 2: Get posts from a subreddit with sort and time filter
  server.registerTool(
    "get_posts",
    {
      title: "Get Posts",
      description: "Get posts from a specific subreddit. Supports sort modes (hot, new, top, rising, controversial) and time filters for top/controversial.",
      inputSchema: getPostsSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await runOperation("get_posts", input, context);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(result, null, 2),
          }],
        };
      } catch (error) {
        return {
          content: [{
            type: "text",
            text: `Error fetching posts: ${error instanceof Error ? error.message : String(error)}`,
          }],
          isError: true,
        };
      }
    }
  );

  // Tool 3: Get specific post with comments
  server.registerTool(
    "get_post",
    {
      title: "Get Post",
      description: "Get a specific Reddit post and its comments. postId accepts a Reddit post ID (from search or hot results), a full Reddit URL, or a share reference (s/<token> or r/<sub>/s/<token>). The optional subreddit hint scopes bare IDs and bare share fragments (s/<token>) to a subreddit or user profile. Full scoped paths (r/<sub>/comments/<id>) and full scoped URLs do NOT use the hint.",
      inputSchema: getPostSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await runOperation("get_post", input, context);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(result, null, 2),
          }],
        };
      } catch (error) {
        return {
          content: [{
            type: "text",
            text: `Error fetching post: ${error instanceof Error ? error.message : String(error)}`,
          }],
          isError: true,
        };
      }
    }
  );

  // Tool 4: Search subreddits
  server.registerTool(
    "search_subreddits",
    {
      title: "Search Subreddits",
      description: "Search for subreddits on Reddit via Redlib. Returns subreddit names, subscriber counts, and descriptions.",
      inputSchema: searchSubredditsSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await runOperation("search_subreddits", input, context);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(result, null, 2),
          }],
        };
      } catch (error) {
        return {
          content: [{
            type: "text",
            text: `Error searching subreddits: ${error instanceof Error ? error.message : String(error)}`,
          }],
          isError: true,
        };
      }
    }
  );

  // Tool 5: Search users
  server.registerTool(
    "search_users",
    {
      title: "Search Users",
      description: "Search for Reddit users via Redlib. Returns usernames; profile descriptions are included only when the result markup supplies one.",
      inputSchema: searchUsersSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await runOperation("search_users", input, context);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(result, null, 2),
          }],
        };
      } catch (error) {
        return {
          content: [{
            type: "text",
            text: `Error searching users: ${error instanceof Error ? error.message : String(error)}`,
          }],
          isError: true,
        };
      }
    }
  );

  // Tool 6: Get subreddit info from sidebar
  server.registerTool(
    "get_subreddit_info",
    {
      title: "Get Subreddit Info",
      description: "Get detailed information about a subreddit (description, rules, etc.) from the Redlib sidebar page.",
      inputSchema: getSubredditInfoSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await runOperation("get_subreddit_info", input, context);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(result, null, 2),
          }],
        };
      } catch (error) {
        return {
          content: [{
            type: "text",
            text: `Error fetching subreddit info: ${error instanceof Error ? error.message : String(error)}`,
          }],
          isError: true,
        };
      }
    }
  );

  // Tool 7: Get user profile
  server.registerTool(
    "get_user",
    {
      title: "Get User",
      description: "Get a Reddit user's profile information, posts, and comments via Redlib. Returns profile details (karma, cake day, description) and content listings.",
      inputSchema: getUserSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await runOperation("get_user", input, context);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(result, null, 2),
          }],
        };
      } catch (error) {
        return {
          content: [{
            type: "text",
            text: `Error fetching user profile: ${error instanceof Error ? error.message : String(error)}`,
          }],
          isError: true,
        };
      }
    }
  );

  // Tool 8: Get Reddit front page (popular or r/all)
  server.registerTool(
    "get_front_page",
    {
      title: "Get Front Page",
      description: "Get posts from the Reddit front page — either the popular feed or r/all. Supports sort modes (hot, new, top, rising, controversial) and time filters for top/controversial.",
      inputSchema: getFrontPageSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await runOperation("get_front_page", input, context);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(result, null, 2),
          }],
        };
      } catch (error) {
        return {
          content: [{
            type: "text",
            text: `Error fetching front page: ${error instanceof Error ? error.message : String(error)}`,
          }],
          isError: true,
        };
      }
    }
  );

  // Tool 9: Search comments
  server.registerTool(
    "search_comments",
    {
      title: "Search Comments",
      description: "Search Reddit comments via Redlib. Returns comment text, author, score, and the comment permalink plus a derived parent-post permalink when the link identifies the post. Supported sorts: relevance, top, new.",
      inputSchema: searchCommentsSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await runOperation("search_comments", input, context);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(result, null, 2),
          }],
        };
      } catch (error) {
        return {
          content: [{
            type: "text",
            text: `Error searching comments: ${error instanceof Error ? error.message : String(error)}`,
          }],
          isError: true,
        };
      }
    }
  );

  // Tool 10: Get subreddit wiki page
  server.registerTool(
    "get_wiki_page",
    {
      title: "Get Wiki Page",
      description: "Get the contents of a subreddit's wiki page via Redlib. Returns the page title and wiki content.",
      inputSchema: getWikiPageSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const result = await runOperation("get_wiki_page", input, context);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(result, null, 2),
          }],
        };
      } catch (error) {
        return {
          content: [{
            type: "text",
            text: `Error fetching wiki page: ${error instanceof Error ? error.message : String(error)}`,
          }],
          isError: true,
        };
      }
    }
  );
}
