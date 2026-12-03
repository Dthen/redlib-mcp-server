import type { FetchLike, RedlibBase, RedlibLimits } from "../request.js";

/**
 * The dispatch-time application context.
 *
 * Operations receive this object WHOLE and pass it unchanged to
 * `fetchRedlibHtml` / `fetchRedlibHtmlPair`: no operation rebuilds a
 * `{base, fetch, limits}` subset. Extra fields therefore flow to the fetch
 * seam without per-operation edits (cancellation adds `signal` later).
 */
export interface OperationContext {
  /** Normalised private Redlib base (normalised exactly once at dispatch). */
  base: RedlibBase;
  /** Public base used to build returned permalinks; never fetched. */
  publicBaseUrl: string;
  /** Test-only fetch injection. */
  fetch?: FetchLike;
  /** Test-only transport limit overrides. */
  limits?: Partial<RedlibLimits>;
  /** Caller cancellation, forwarded by the transport helper. */
  signal?: AbortSignal;
}
