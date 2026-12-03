import type { ExecutableBinding } from "../declaration.js";
import type { GetPostResult } from "../../operations/post.js";
import { renderPostDetails } from "../render.js";

export const postBinding: ExecutableBinding = {
  operation: "get_post",
  render: (result) => renderPostDetails(result as GetPostResult),
};
