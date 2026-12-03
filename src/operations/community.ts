import { tagOperationError } from "../errors.js";
import {
  parseSubredditInfo,
  parseSubredditMeta,
  parseSubredditSearch,
  parseWikiPage,
} from "../parsers.js";
import type {
  SubredditInfo,
  SubredditMeta,
  SubredditSearchResult,
  WikiPage,
} from "../parsers.js";
import {
  encodeSubredditName,
  encodeWikiPage,
  fetchRedlibHtml,
  fetchRedlibHtmlPair,
  redlibUrl,
  withQuery,
} from "../request.js";
import type {
  GetSubredditInfoInput,
  GetWikiPageInput,
  SearchSubredditsInput,
} from "../schemas.js";
import type { OperationContext } from "./types.js";

export interface SearchSubredditsResult {
  query: string;
  resultCount: number;
  subreddits: SubredditSearchResult[];
}

export type SubredditInfoResult = SubredditMeta & SubredditInfo;

export type GetWikiPageResult = WikiPage;

function atParserBoundary<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    throw tagOperationError(error, "parse");
  }
}

export async function searchSubreddits(
  input: SearchSubredditsInput,
  ctx: OperationContext
): Promise<SearchSubredditsResult> {
  try {
    const params = new URLSearchParams();
    params.set("q", input.query);
    params.set("type", "sr");

    const url = withQuery(redlibUrl(ctx.base, "search"), params);
    const html = await fetchRedlibHtml(ctx, { url, kind: "listing" });
    const results = atParserBoundary(() => parseSubredditSearch(html));

    const limited = results.slice(0, input.limit);

    return {
      query: input.query,
      resultCount: limited.length,
      subreddits: limited,
    };
  } catch (error) {
    throw tagOperationError(error);
  }
}

export async function getSubredditInfo(
  input: GetSubredditInfoInput,
  ctx: OperationContext
): Promise<SubredditInfoResult> {
  try {
    const sub = encodeSubredditName(input.subreddit);
    // Sidebar and main page share ONE operation budget through the whole
    // context object; no rebuilt request subset.
    const [sidebarHtml, mainHtml] = await fetchRedlibHtmlPair(
      ctx,
      { url: redlibUrl(ctx.base, "r", sub, "about", "sidebar"), kind: "wiki" },
      { url: redlibUrl(ctx.base, "r", sub, "hot"), kind: "listing" }
    );

    const sidebarInfo = atParserBoundary(() => parseSubredditInfo(sidebarHtml));
    const meta = atParserBoundary(() => parseSubredditMeta(mainHtml, ctx.base.url));

    return {
      ...meta,
      ...sidebarInfo,
      ...(sidebarInfo.description ? { description: sidebarInfo.description } : {}),
      ...(meta.description_short ? { description_short: meta.description_short } : {}),
    };
  } catch (error) {
    throw tagOperationError(error);
  }
}

export async function getWikiPage(
  input: GetWikiPageInput,
  ctx: OperationContext
): Promise<GetWikiPageResult> {
  try {
    const sub = encodeSubredditName(input.subreddit);
    const wikiPage = encodeWikiPage(input.page);
    const url = redlibUrl(ctx.base, "r", sub, "wiki", ...wikiPage.split("/"));
    const html = await fetchRedlibHtml(ctx, { url, kind: "wiki" });
    return atParserBoundary(() => parseWikiPage(html));
  } catch (error) {
    throw tagOperationError(error);
  }
}
