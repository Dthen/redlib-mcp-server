import { tagOperationError } from "../errors.js";
import { parseUserProfile, parseUserSearch } from "../parsers.js";
import type { PostListItem, UserComment, UserSearchResult } from "../parsers.js";
import { encodeUserName, fetchRedlibHtml, redlibUrl, withQuery } from "../request.js";
import type { GetUserInput, SearchUsersInput } from "../schemas.js";
import type { OperationContext } from "./types.js";

export interface SearchUsersResult {
  query: string;
  resultCount: number;
  users: UserSearchResult[];
}

export interface GetUserResult {
  username: string;
  karma?: string;
  cake_day?: string;
  description?: string;
  listing: string;
  sort?: string;
  timeFilter?: string;
  postCount: number;
  commentCount: number;
  posts: PostListItem[];
  comments: UserComment[];
}

function atParserBoundary<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    throw tagOperationError(error, "parse");
  }
}

export async function searchUsers(
  input: SearchUsersInput,
  ctx: OperationContext
): Promise<SearchUsersResult> {
  try {
    const params = new URLSearchParams();
    params.set("q", input.query);
    params.set("type", "user");

    const url = withQuery(redlibUrl(ctx.base, "search"), params);
    const html = await fetchRedlibHtml(ctx, { url, kind: "listing" });
    const results = atParserBoundary(() => parseUserSearch(html, ctx.publicBaseUrl));

    const limited = results.slice(0, input.limit);

    return {
      query: input.query,
      resultCount: limited.length,
      users: limited,
    };
  } catch (error) {
    throw tagOperationError(error);
  }
}

export async function getUser(
  input: GetUserInput,
  ctx: OperationContext
): Promise<GetUserResult> {
  try {
    const params = new URLSearchParams();
    if (input.sort) params.set("sort", input.sort);
    if (input.t) params.set("t", input.t);

    const user = encodeUserName(input.username);
    const listingPath = input.listing === "overview" ? "" : `/${input.listing}`;
    const url = withQuery(`${redlibUrl(ctx.base, "user", user)}${listingPath}`, params);
    const html = await fetchRedlibHtml(ctx, { url, kind: "user" });
    const profile = atParserBoundary(() =>
      parseUserProfile(html, ctx.base.url, ctx.publicBaseUrl)
    );

    const limitedPosts = profile.posts.slice(0, input.limit);
    const limitedComments = profile.comments.slice(0, input.limit);

    return {
      username: profile.username,
      ...(profile.karma ? { karma: profile.karma } : {}),
      ...(profile.cake_day ? { cake_day: profile.cake_day } : {}),
      ...(profile.description ? { description: profile.description } : {}),
      listing: input.listing || "overview",
      ...(input.sort ? { sort: input.sort } : {}),
      ...(input.t ? { timeFilter: input.t } : {}),
      postCount: limitedPosts.length,
      commentCount: limitedComments.length,
      posts: limitedPosts,
      comments: limitedComments,
    };
  } catch (error) {
    throw tagOperationError(error);
  }
}
