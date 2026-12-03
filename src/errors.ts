import { RedlibRequestError } from "./request.js";
import { PostFetchError } from "./post-fetch.js";
import { PostReferenceError } from "./post-reference.js";

/**
 * One typed failure boundary for application operations.
 *
 * Classification is by typed origin only — never by inspecting `message`.
 * MCP adapters keep the original message text, so wrapping an existing
 * transport error must not change the diagnostic MCP clients already see.
 */

export type OperationErrorType =
  | "usage"
  | "config"
  | "http"
  | "network"
  | "timeout"
  | "too_large"
  | "upstream"
  | "parse"
  | "internal"
  | "interrupted";

export interface OperationErrorDetails {
  /** Known upstream HTTP status for a final `http-status` failure. */
  upstream_status?: number;
}

export interface OperationErrorOptions {
  exitCode?: number;
  details?: OperationErrorDetails;
  cause?: unknown;
}

/** Typed application failure carrying the contract's `error_type` and exit. */
export class OperationError extends Error {
  readonly error_type: OperationErrorType;
  readonly exitCode: number;
  readonly details: OperationErrorDetails;

  constructor(
    error_type: OperationErrorType,
    message: string,
    options: OperationErrorOptions = {}
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "OperationError";
    this.error_type = error_type;
    this.exitCode = options.exitCode ?? 1;
    this.details = options.details ?? {};
  }
}

type RequestClassification = {
  error_type: OperationErrorType;
  exitCode: number;
};

/**
 * Complete mapping of the existing transport codes. Codes owned by the post
 * path are included here so classification does not depend on which fetch
 * helper produced the error.
 */
const REQUEST_ERRORS: Record<string, RequestClassification> = {
  "invalid-segment": { error_type: "usage", exitCode: 2 },
  "invalid-base": { error_type: "config", exitCode: 2 },
  "http-status": { error_type: "http", exitCode: 1 },
  network: { error_type: "network", exitCode: 1 },
  timeout: { error_type: "timeout", exitCode: 1 },
  "too-large": { error_type: "too_large", exitCode: 1 },
  "unsafe-redirect": { error_type: "upstream", exitCode: 1 },
  "redirect-loop": { error_type: "upstream", exitCode: 1 },
  "too-many-redirects": { error_type: "upstream", exitCode: 1 },
  "redirect-id-conflict": { error_type: "upstream", exitCode: 1 },
  "error-page": { error_type: "upstream", exitCode: 1 },
  "unexpected-structure": { error_type: "upstream", exitCode: 1 },
};

const POST_FETCH_ERRORS: Record<string, RequestClassification> = {
  "http-status": { error_type: "http", exitCode: 1 },
  network: { error_type: "network", exitCode: 1 },
  timeout: { error_type: "timeout", exitCode: 1 },
  "too-large": { error_type: "too_large", exitCode: 1 },
  "unsafe-redirect": { error_type: "upstream", exitCode: 1 },
  "redirect-loop": { error_type: "upstream", exitCode: 1 },
  "too-many-redirects": { error_type: "upstream", exitCode: 1 },
  "redirect-id-conflict": { error_type: "upstream", exitCode: 1 },
};

/** Extra context supplied at the call site that produced the exception. */
export type OperationErrorStage = "parse";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected operation failure";
}

/**
 * Convert any exception into exactly one `OperationError`.
 *
 * `stage` tags an exception escaping an existing HTML `parse*` call site as
 * `parse`; everything else falls back to `internal`. Already-typed boundaries
 * are preserved as-is so callers cannot relabel them.
 */
export function tagOperationError(error: unknown, stage?: OperationErrorStage): OperationError {
  if (error instanceof OperationError) return error;

  if (error instanceof PostReferenceError) {
    return new OperationError("usage", error.message, { exitCode: 2, cause: error });
  }

  if (error instanceof RedlibRequestError) {
    const mapped = REQUEST_ERRORS[error.code] ?? { error_type: "internal", exitCode: 1 };
    const details: OperationErrorDetails = {};
    if (mapped.error_type === "http" && typeof error.status === "number") {
      details.upstream_status = error.status;
    }
    return new OperationError(mapped.error_type, error.message, {
      exitCode: mapped.exitCode,
      details,
      cause: error,
    });
  }

  if (error instanceof PostFetchError) {
    const mapped = POST_FETCH_ERRORS[error.code] ?? { error_type: "internal", exitCode: 1 };
    const details: OperationErrorDetails = {};
    if (mapped.error_type === "http" && typeof error.status === "number") {
      details.upstream_status = error.status;
    }
    return new OperationError(mapped.error_type, error.message, {
      exitCode: mapped.exitCode,
      details,
      cause: error,
    });
  }

  if (stage === "parse") {
    return new OperationError("parse", messageOf(error), { exitCode: 1, cause: error });
  }

  return new OperationError("internal", messageOf(error), { exitCode: 1, cause: error });
}
