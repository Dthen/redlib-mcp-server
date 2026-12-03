import type { ExecutableBinding } from "../declaration.js";
import type { GetPostsResult } from "../../operations/posts.js";
import { renderPostsResult } from "../render.js";

export const postsBinding: ExecutableBinding = {
  operation: "get_posts",
  render: (result) => renderPostsResult(result as GetPostsResult),
};
