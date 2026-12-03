import type { ExecutableBinding } from "../declaration.js";
import type { GetUserResult } from "../../operations/user.js";
import { renderUserResult } from "../render.js";

export const userBinding: ExecutableBinding = {
  operation: "get_user",
  render: (result) => renderUserResult(result as GetUserResult),
};
