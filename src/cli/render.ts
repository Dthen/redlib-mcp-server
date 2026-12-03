import type { SearchCommentsResult, SearchPostsResult } from "../operations/posts.js";
import type { GetFrontPageResult, GetPostsResult } from "../operations/posts.js";
import type {
  GetWikiPageResult,
  SearchSubredditsResult,
  SubredditInfoResult,
} from "../operations/community.js";
import type { GetUserResult, SearchUsersResult } from "../operations/user.js";
import type { GetPostResult } from "../operations/post.js";

type PostListItem = SearchPostsResult["posts"][number];
type CommentSearchItem = SearchCommentsResult["comments"][number];
type PostComment = GetPostResult["comments"][number];
type UserComment = GetUserResult["comments"][number];

/**
 * Human output. Record fields keep LF/tab (they are structured separators in
 * bodies) but escape every other C0/C1 control. Diagnostics use the stricter
 * escaper so they remain exactly one line.
 */
export function escapeRecordField(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, (character) => {
    return `\\u${character.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase()}`;
  });
}

export function escapeDiagnostic(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, (character) => {
    return `\\u${character.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase()}`;
  });
}

function scoreLabel(score: number | null, hidden?: boolean): string {
  if (hidden) return "hidden";
  if (score === null) return "unknown";
  return String(score);
}

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

function metadata(result: { sort: string; timeFilter?: string }): string {
  const parts = [`sort: ${result.sort}`];
  if (result.timeFilter) parts.push(`time: ${result.timeFilter}`);
  return parts.join(", ");
}

export function renderPostRecord(post: PostListItem, index: number): string {
  const lines: string[] = [];
  lines.push(`${index + 1}. ${escapeRecordField(post.id)} — ${escapeRecordField(post.title)}`);
  lines.push(
    `   r/${escapeRecordField(post.subreddit)} · ${escapeRecordField(post.author)} · ` +
      `score ${scoreLabel(post.score, post.score_hidden)} · ${plural(post.commentCount, "comment")}`
  );
  if (post.permalink) lines.push(`   ${escapeRecordField(post.permalink)}`);
  if (post.flair) lines.push(`   flair: ${escapeRecordField(post.flair.text)}`);

  const flags: string[] = [];
  if (post.post_type) flags.push(`type: ${post.post_type}`);
  if (post.stickied) flags.push("stickied");
  if (post.nsfw) flags.push("nsfw");
  if (post.spoiler) flags.push("spoiler");
  if (flags.length > 0) lines.push(`   ${flags.join(" · ")}`);

  if (post.created_utc) {
    const relative = post.created_relative ? ` (${escapeRecordField(post.created_relative)})` : "";
    lines.push(`   created: ${escapeRecordField(post.created_utc)}${relative}`);
  }
  if (post.thumbnail_url) lines.push(`   thumbnail: ${escapeRecordField(post.thumbnail_url)}`);
  if (post.external_url) lines.push(`   external: ${escapeRecordField(post.external_url)}`);
  return lines.join("\n");
}

export function renderCommentRecord(comment: CommentSearchItem, index: number): string {
  const lines: string[] = [];
  const where = comment.subreddit ? ` · r/${escapeRecordField(comment.subreddit)}` : "";
  lines.push(
    `${index + 1}. ${escapeRecordField(comment.author)} · ` +
      `score ${scoreLabel(comment.score, comment.score_hidden)}${where}`
  );
  for (const textLine of comment.text.split("\n")) {
    lines.push(`   ${escapeRecordField(textLine)}`);
  }
  if (comment.linkTitle) lines.push(`   post: ${escapeRecordField(comment.linkTitle)}`);
  if (comment.permalink) lines.push(`   ${escapeRecordField(comment.permalink)}`);
  if (comment.parent_permalink) lines.push(`   parent: ${escapeRecordField(comment.parent_permalink)}`);
  if (comment.created_utc) {
    const relative = comment.created_relative ? ` (${escapeRecordField(comment.created_relative)})` : "";
    lines.push(`   created: ${escapeRecordField(comment.created_utc)}${relative}`);
  }
  if (comment.media) {
    for (const media of comment.media) {
      lines.push(`   media: ${media.type} ${escapeRecordField(media.url)}`);
    }
  }
  return lines.join("\n");
}

export function renderPostSearch(result: SearchPostsResult): string {
  const heading =
    `Results for "${escapeRecordField(result.query)}" (${metadata(result)}): ` +
    plural(result.resultCount, "post");
  if (result.posts.length === 0) return `${heading}\n\nNo posts returned.`;
  return [heading, "", ...result.posts.map((post, index) => renderPostRecord(post, index))].join("\n");
}

export function renderCommentSearch(result: SearchCommentsResult): string {
  const heading =
    `Results for "${escapeRecordField(result.query)}" (${metadata(result)}): ` +
    plural(result.resultCount, "comment");
  if (result.comments.length === 0) return `${heading}\n\nNo comments returned.`;
  return [
    heading,
    "",
    ...result.comments.map((comment, index) => renderCommentRecord(comment, index)),
  ].join("\n");
}

function renderPostComment(comment: PostComment, depth: number, index: number): string[] {
  const indent = "  ".repeat(depth);
  const bodyIndent = `${indent}   `;
  const op = comment.author_is_op ? " · OP" : "";
  const lines = [
    `${indent}${index + 1}. ${escapeRecordField(comment.author)} · ` +
      `score ${scoreLabel(comment.score, comment.score_hidden)}${op}`,
  ];
  for (const textLine of comment.text.split("\n")) {
    lines.push(`${bodyIndent}${escapeRecordField(textLine)}`);
  }
  if (comment.permalink) lines.push(`${bodyIndent}${escapeRecordField(comment.permalink)}`);
  if (comment.created_utc) {
    const relative = comment.created_relative
      ? ` (${escapeRecordField(comment.created_relative)})`
      : "";
    lines.push(`${bodyIndent}created: ${escapeRecordField(comment.created_utc)}${relative}`);
  }
  if (comment.media) {
    for (const media of comment.media) {
      lines.push(`${bodyIndent}media: ${media.type} ${escapeRecordField(media.url)}`);
    }
  }
  for (const [replyIndex, reply] of (comment.replies ?? []).entries()) {
    lines.push(...renderPostComment(reply, depth + 1, replyIndex));
  }
  return lines;
}

/** `get_post` human rendering: identity, full body, then the comment tree. */
export function renderPostDetails(result: GetPostResult): string {
  const flags: string[] = [];
  if (result.post_type) flags.push(`type: ${result.post_type}`);
  if (result.nsfw) flags.push("nsfw");
  if (result.spoiler) flags.push("spoiler");
  if (result.author_flair) flags.push(`author flair: ${result.author_flair}`);

  const lines = [
    `Post: ${result.id ? `${escapeRecordField(result.id)} — ` : ""}${escapeRecordField(result.title)}`,
    `r/${escapeRecordField(result.subreddit)} · ${escapeRecordField(result.author)} · ` +
      `score ${scoreLabel(result.score, result.score_hidden)} · ` +
      `${plural(result.commentCount, "comment")} on page · ` +
      `${plural(result.comments.length, "top-level comment")} returned`,
  ];
  if (result.permalink) lines.push(escapeRecordField(result.permalink));
  if (result.flair) lines.push(`flair: ${escapeRecordField(result.flair.text)}`);
  if (flags.length > 0) lines.push(flags.join(" · "));
  if (result.created_utc) {
    const relative = result.created_relative
      ? ` (${escapeRecordField(result.created_relative)})`
      : "";
    lines.push(`created: ${escapeRecordField(result.created_utc)}${relative}`);
  }
  if (result.external_url) lines.push(`external: ${escapeRecordField(result.external_url)}`);
  if (result.media) {
    for (const media of result.media) {
      lines.push(`media: ${media.type} ${escapeRecordField(media.url)}`);
    }
  }

  lines.push("", "Body:");
  for (const bodyLine of result.body.split("\n")) {
    lines.push(escapeRecordField(bodyLine));
  }

  if (result.comments.length === 0) {
    lines.push("", "No comments returned.");
  } else {
    lines.push("", "Comments:");
    for (const [index, comment] of result.comments.entries()) {
      lines.push(...renderPostComment(comment, 0, index));
    }
  }
  return lines.join("\n");
}

function renderPostCollection(heading: string, posts: PostListItem[]): string {
  if (posts.length === 0) return `${heading}\n\nNo posts returned.`;
  return [heading, "", ...posts.map((post, index) => renderPostRecord(post, index))].join("\n");
}

export function renderPostsResult(result: GetPostsResult): string {
  return renderPostCollection(
    `Results for r/${escapeRecordField(result.subreddit)} (${metadata(result)}): ` +
      plural(result.resultCount, "post"),
    result.posts
  );
}

export function renderFrontPageResult(result: GetFrontPageResult): string {
  const meta = [`feed: ${result.feed}`, `sort: ${result.sort}`];
  if (result.timeFilter) meta.push(`time: ${result.timeFilter}`);
  return renderPostCollection(
    `Front page (${meta.join(", ")}): ${plural(result.resultCount, "post")}`,
    result.posts
  );
}

export function renderSubredditSearchResult(result: SearchSubredditsResult): string {
  const heading = `Search results for "${escapeRecordField(result.query)}": ` +
    plural(result.resultCount, "subreddit");
  if (result.subreddits.length === 0) return `${heading}\n\nNo subreddits returned.`;
  const records = result.subreddits.map((subreddit, index) => {
    const lines = [
      `${index + 1}. r/${escapeRecordField(subreddit.name)}` +
        (subreddit.subscribers ? ` · ${escapeRecordField(subreddit.subscribers)}` : ""),
    ];
    if (subreddit.description) lines.push(`   ${escapeRecordField(subreddit.description)}`);
    return lines.join("\n");
  });
  return [heading, "", ...records].join("\n");
}

export function renderUserSearchResult(result: SearchUsersResult): string {
  const heading =
    `Search results for "${escapeRecordField(result.query)}": ` + plural(result.resultCount, "user");
  if (result.users.length === 0) return `${heading}\n\nNo users returned.`;
  const records = result.users.map((user, index) => {
    const lines = [`${index + 1}. ${escapeRecordField(user.username)}`];
    if (user.description) lines.push(`   ${escapeRecordField(user.description)}`);
    return lines.join("\n");
  });
  return [heading, "", ...records].join("\n");
}

export function renderSubredditInfoResult(result: SubredditInfoResult): string {
  const humanTitle = result.display_title ?? result.title;
  const subredditLabel = result.name
    ? result.name.startsWith("r/")
      ? result.name
      : `r/${result.name}`
    : undefined;
  const heading = humanTitle
    ? `Subreddit: ${escapeRecordField(humanTitle)}`
    : subredditLabel
      ? `Subreddit: ${escapeRecordField(subredditLabel)}`
      : "Subreddit information";
  const lines = [heading];

  const fields: Array<[string, string | undefined]> = [
    ["name", result.name],
    ["title", result.title],
    ["display title", result.display_title],
    ["subscribers", result.subscribers],
    ["subscribers (exact)", result.subscribers_exact],
    ["active users", result.active_users],
    ["active users (exact)", result.active_users_exact],
    ["created", result.created],
    ["icon", result.icon_url],
  ];
  for (const [label, value] of fields) {
    if (value) lines.push(`${label}: ${escapeRecordField(value)}`);
  }

  if (result.description) {
    lines.push("", "Description:");
    for (const line of result.description.split("\n")) lines.push(escapeRecordField(line));
  }
  if (result.description_short) {
    lines.push("", "Short description:", escapeRecordField(result.description_short));
  }
  if (result.rules) {
    lines.push("", "Rules:");
    for (const [index, rule] of result.rules.entries()) {
      lines.push(`${index + 1}. ${escapeRecordField(rule)}`);
    }
  }
  return lines.join("\n");
}

function renderUserCommentRecord(comment: UserComment, index: number): string {
  const where = comment.subreddit ? ` · r/${escapeRecordField(comment.subreddit)}` : "";
  const lines = [`${index + 1}. score ${scoreLabel(comment.score)}${where}`];
  for (const textLine of comment.text.split("\n")) {
    lines.push(`   ${escapeRecordField(textLine)}`);
  }
  if (comment.linkTitle) lines.push(`   post: ${escapeRecordField(comment.linkTitle)}`);
  if (comment.linkHref) lines.push(`   ${escapeRecordField(comment.linkHref)}`);
  if (comment.created_utc) {
    const relative = comment.created_relative
      ? ` (${escapeRecordField(comment.created_relative)})`
      : "";
    lines.push(`   created: ${escapeRecordField(comment.created_utc)}${relative}`);
  }
  if (comment.media) {
    for (const media of comment.media) {
      lines.push(`   media: ${media.type} ${escapeRecordField(media.url)}`);
    }
  }
  return lines.join("\n");
}

export function renderUserResult(result: GetUserResult): string {
  const lines = [`User: ${escapeRecordField(result.username)}`];
  if (result.karma) lines.push(`karma: ${escapeRecordField(result.karma)}`);
  if (result.cake_day) lines.push(`cake day: ${escapeRecordField(result.cake_day)}`);
  if (result.description) lines.push(`description: ${escapeRecordField(result.description)}`);
  const meta = [`listing: ${result.listing}`];
  if (result.sort) meta.push(`sort: ${result.sort}`);
  if (result.timeFilter) meta.push(`time: ${result.timeFilter}`);
  lines.push(meta.join(", "));

  lines.push("", `Posts (${result.postCount} returned):`);
  if (result.posts.length === 0) {
    lines.push("No posts returned.");
  } else {
    for (const [index, post] of result.posts.entries()) {
      lines.push(...renderPostRecord(post, index).split("\n").map((line) => `  ${line}`));
    }
  }

  lines.push("", `Comments (${result.commentCount} returned):`);
  if (result.comments.length === 0) {
    lines.push("No comments returned.");
  } else {
    for (const [index, comment] of result.comments.entries()) {
      lines.push(...renderUserCommentRecord(comment, index).split("\n").map((line) => `  ${line}`));
    }
  }
  return lines.join("\n");
}

export function renderWikiResult(result: GetWikiPageResult): string {
  const lines = [`Title: ${escapeRecordField(result.title)}`];
  if (result.content === "") {
    lines.push("", "No wiki content returned.");
  } else {
    lines.push("");
    for (const line of result.content.split("\n")) lines.push(escapeRecordField(line));
  }
  return lines.join("\n");
}
