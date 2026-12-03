import type { ExecutableBinding } from "../declaration.js";
import type { SearchPostsResult } from "../../operations/posts.js";
import { renderPostSearch } from "../render.js";

export const searchPostsBinding: ExecutableBinding = {
  operation: "search_posts",
  render: (result) => renderPostSearch(result as SearchPostsResult),
};
