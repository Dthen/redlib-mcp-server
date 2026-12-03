import type { ExecutableBinding } from "../declaration.js";
import type { GetFrontPageResult } from "../../operations/posts.js";
import { renderFrontPageResult } from "../render.js";

export const frontPageBinding: ExecutableBinding = {
  operation: "get_front_page",
  render: (result) => renderFrontPageResult(result as GetFrontPageResult),
};
