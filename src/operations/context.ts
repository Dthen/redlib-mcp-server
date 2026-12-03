import { normalizeRedlibBase } from "../request.js";
import { tagOperationError } from "../errors.js";
import type { OperationContext } from "./types.js";

/**
 * The single owner of operation configuration.
 *
 * Reads only the two documented environment variables, applies the pinned
 * defaults with `??` (unset, not empty, falls back), strips trailing slashes
 * from the public base exactly as the MCP path does and normalises the private
 * base ONCE. Called at dispatch only — never at import time, and never for
 * help/version.
 */
export function resolveContext(env: Record<string, string | undefined>): OperationContext {
  const rawBase = env.REDLIB_URL ?? "http://localhost:8080";
  const publicBaseUrl = (env.REDLIB_PUBLIC_URL ?? "https://www.reddit.com").replace(/\/+$/, "");

  try {
    return {
      base: normalizeRedlibBase(rawBase),
      publicBaseUrl,
    };
  } catch (error) {
    throw tagOperationError(error);
  }
}
