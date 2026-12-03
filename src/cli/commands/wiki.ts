import type { ExecutableBinding } from "../declaration.js";
import type { GetWikiPageResult } from "../../operations/community.js";
import { renderWikiResult } from "../render.js";

export const wikiBinding: ExecutableBinding = {
  operation: "get_wiki_page",
  render: (result) => renderWikiResult(result as GetWikiPageResult),
};
