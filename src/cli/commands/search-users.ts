import type { ExecutableBinding } from "../declaration.js";
import type { SearchUsersResult } from "../../operations/user.js";
import { renderUserSearchResult } from "../render.js";

export const searchUsersBinding: ExecutableBinding = {
  operation: "search_users",
  render: (result) => renderUserSearchResult(result as SearchUsersResult),
};
