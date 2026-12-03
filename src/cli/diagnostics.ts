import type { OperationError, OperationErrorType } from "../errors.js";
import { escapeDiagnostic } from "./render.js";

export interface Diagnostic {
  error_type: OperationErrorType;
  message: string;
  error_details: Record<string, unknown>;
}

/**
 * Safe CLI summaries selected by typed origin. Raw Error.message values from
 * the transport/parser layers are never forwarded here; usage messages are
 * produced by the CLI itself and are already safe.
 */
export function diagnosticFor(error: OperationError): Diagnostic {
  switch (error.error_type) {
    case "usage":
      return { error_type: "usage", message: error.message, error_details: {} };
    case "config":
      return { error_type: "config", message: "Invalid Redlib configuration", error_details: {} };
    case "http": {
      const status = error.details.upstream_status;
      return {
        error_type: "http",
        message:
          typeof status === "number"
            ? `Redlib returned HTTP ${status}`
            : "Redlib returned an unusable HTTP response",
        error_details: typeof status === "number" ? { upstream_status: status } : {},
      };
    }
    case "network":
      return { error_type: "network", message: "Could not reach Redlib", error_details: {} };
    case "timeout":
      return { error_type: "timeout", message: "Redlib request timed out", error_details: {} };
    case "too_large":
      return { error_type: "too_large", message: "Redlib response was too large", error_details: {} };
    case "upstream":
      return { error_type: "upstream", message: "Redlib returned an unusable page", error_details: {} };
    case "parse":
      return { error_type: "parse", message: "Could not parse the Redlib response", error_details: {} };
    case "interrupted":
      return { error_type: "interrupted", message: "Interrupted", error_details: {} };
    case "internal":
    default:
      return { error_type: "internal", message: "Unexpected internal failure", error_details: {} };
  }
}

/** Human diagnostics are exactly one escaped line plus its final LF. */
export function humanDiagnostic(diagnostic: Diagnostic): string {
  return `redlib: ${diagnostic.error_type}: ${escapeDiagnostic(diagnostic.message)}\n`;
}

/** JSON failures have exactly the ordered contract root keys. */
export function jsonDiagnostic(diagnostic: Diagnostic): string {
  return (
    JSON.stringify({
      error: diagnostic.message,
      outcome: "cli_error",
      error_type: diagnostic.error_type,
      error_details: diagnostic.error_details,
    }) + "\n"
  );
}
