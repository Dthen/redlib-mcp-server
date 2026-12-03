import { OperationError } from "../errors.js";
import type {
  GetFrontPageInput,
  GetPostInput,
  GetPostsInput,
  GetSubredditInfoInput,
  GetUserInput,
  GetWikiPageInput,
  SearchCommentsInput,
  SearchPostsInput,
  SearchSubredditsInput,
  SearchUsersInput,
} from "../schemas.js";
import { getSubredditInfo, getWikiPage, searchSubreddits } from "./community.js";
import type {
  GetWikiPageResult,
  SearchSubredditsResult,
  SubredditInfoResult,
} from "./community.js";
import { getPost } from "./post.js";
import type { GetPostResult } from "./post.js";
import { getFrontPage, getPosts, searchComments, searchPosts } from "./posts.js";
import type {
  GetFrontPageResult,
  GetPostsResult,
  SearchCommentsResult,
  SearchPostsResult,
} from "./posts.js";
import { getUser, searchUsers } from "./user.js";
import type { GetUserResult, SearchUsersResult } from "./user.js";
import type { OperationContext } from "./types.js";

/**
 * Operation dispatch registry. Only implemented operations are present — no
 * placeholder entries. Later slices add their owned operations here.
 */
export interface OperationMap {
  search_posts: { input: SearchPostsInput; output: SearchPostsResult };
  get_posts: { input: GetPostsInput; output: GetPostsResult };
  get_post: { input: GetPostInput; output: GetPostResult };
  search_subreddits: { input: SearchSubredditsInput; output: SearchSubredditsResult };
  search_users: { input: SearchUsersInput; output: SearchUsersResult };
  get_subreddit_info: { input: GetSubredditInfoInput; output: SubredditInfoResult };
  get_user: { input: GetUserInput; output: GetUserResult };
  get_front_page: { input: GetFrontPageInput; output: GetFrontPageResult };
  search_comments: { input: SearchCommentsInput; output: SearchCommentsResult };
  get_wiki_page: { input: GetWikiPageInput; output: GetWikiPageResult };
}

export type OperationName = keyof OperationMap;

const registry: {
  [K in OperationName]: (
    input: OperationMap[K]["input"],
    ctx: OperationContext
  ) => Promise<OperationMap[K]["output"]>;
} = {
  search_posts: searchPosts,
  get_posts: getPosts,
  get_post: getPost,
  search_subreddits: searchSubreddits,
  search_users: searchUsers,
  get_subreddit_info: getSubredditInfo,
  get_user: getUser,
  get_front_page: getFrontPage,
  search_comments: searchComments,
  get_wiki_page: getWikiPage,
};

/** Dispatch one already-validated operation input to its implementation. */
export async function runOperation<K extends OperationName>(
  name: K,
  input: OperationMap[K]["input"],
  ctx: OperationContext
): Promise<OperationMap[K]["output"]> {
  const operation = registry[name] as
    | ((input: unknown, context: OperationContext) => Promise<unknown>)
    | undefined;
  if (typeof operation !== "function") {
    throw new OperationError("internal", `Unknown operation: ${String(name)}`);
  }
  return (await operation(input, ctx)) as OperationMap[K]["output"];
}
