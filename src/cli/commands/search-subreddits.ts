import type { ExecutableBinding } from "../declaration.js";
import type { SearchSubredditsResult } from "../../operations/community.js";
import { renderSubredditSearchResult } from "../render.js";

export const searchSubredditsBinding: ExecutableBinding = {
  operation: "search_subreddits",
  render: (result) => renderSubredditSearchResult(result as SearchSubredditsResult),
};
