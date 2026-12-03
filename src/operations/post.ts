import { OperationError, tagOperationError } from "../errors.js";
import { parsePostDetails } from "../parsers.js";
import type { PostDetails } from "../parsers.js";
import { fetchPostHtml } from "../post-fetch.js";
import { parsePostReference } from "../post-reference.js";
import type { GetPostInput } from "../schemas.js";
import type { OperationContext } from "./types.js";

export type GetPostResult = PostDetails;

function parseAtBoundary<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    throw tagOperationError(error, "parse");
  }
}

/**
 * `get_post` — raw reference hint, bounded post fetch, one fallback, parser
 * and the existing title/id/mismatch validity guards. The explicit
 * `comment_sort` wins over a sort embedded in the reference inside
 * `fetchPostHtml`; omission preserves the URL/default behaviour.
 */
export async function getPost(
  input: GetPostInput,
  ctx: OperationContext
): Promise<GetPostResult> {
  try {
    const bases = { baseUrl: ctx.base.url, publicBaseUrl: ctx.publicBaseUrl };

    // The hint is deliberately passed RAW: the reference parser owns hint
    // validity and treats an unrecognised hint as absent.
    const ref = parsePostReference(input.postId, input.subreddit, bases);

    const { html, expectedPostId: fetchedId } = await fetchPostHtml(ref, bases, {
      commentSort: input.comment_sort,
      fetch: ctx.fetch,
      limits: ctx.limits,
      signal: ctx.signal,
    });

    const postData = parseAtBoundary(() =>
      parsePostDetails(html, input.comment_limit, ctx.base.url, ctx.publicBaseUrl)
    );

    // Validity guard: enforce title and post ID before returning.
    if (!postData.title || postData.title.trim().length === 0) {
      throw new OperationError("upstream", "No valid post found: page has no title", {
        exitCode: 1,
      });
    }

    const returnedId = postData.id;
    if (!returnedId || !/^[A-Za-z0-9]+$/.test(returnedId)) {
      throw new OperationError("upstream", "No valid post found: page has no valid post ID", {
        exitCode: 1,
      });
    }

    if (fetchedId !== undefined && returnedId.toLowerCase() !== fetchedId.toLowerCase()) {
      throw new OperationError(
        "upstream",
        `Post ID mismatch: expected ${fetchedId}, got ${returnedId}`,
        { exitCode: 1 }
      );
    }

    return postData;
  } catch (error) {
    throw tagOperationError(error);
  }
}
