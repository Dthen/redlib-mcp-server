import type { ExecutableBinding } from "../declaration.js";
import type { SubredditInfoResult } from "../../operations/community.js";
import { renderSubredditInfoResult } from "../render.js";

export const subredditInfoBinding: ExecutableBinding = {
  operation: "get_subreddit_info",
  render: (result) => renderSubredditInfoResult(result as SubredditInfoResult),
};
