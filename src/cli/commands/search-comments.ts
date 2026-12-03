import type { ExecutableBinding } from "../declaration.js";
import type { SearchCommentsResult } from "../../operations/posts.js";
import { renderCommentSearch } from "../render.js";

export const searchCommentsBinding: ExecutableBinding = {
  operation: "search_comments",
  render: (result) => renderCommentSearch(result as SearchCommentsResult),
};
