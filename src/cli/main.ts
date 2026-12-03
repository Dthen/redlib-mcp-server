import { OperationError, tagOperationError } from "../errors.js";
import { resolveContext } from "../operations/context.js";
import { runOperation } from "../operations/index.js";
import { parseInvocation, UsageError } from "./argv.js";
import type { Invocation } from "./argv.js";
import type { CliRegistry } from "./declaration.js";
import { diagnosticFor, humanDiagnostic, jsonDiagnostic } from "./diagnostics.js";
import type { Diagnostic } from "./diagnostics.js";
import { commandHelp, rootHelp, versionText } from "./help.js";
import { OutputWriter } from "./output.js";

export interface CliDeps {
  registry: CliRegistry;
  env: Record<string, string | undefined>;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
}

export interface CliResult {
  exitCode: number;
  error_type?: OperationError["error_type"];
  /** Internal test-visible usage origin; never serialised. */
  reason?: string;
  /** An in-flight output write was abandoned after SIGINT; force exit 130. */
  abandonedOutput?: boolean;
}

interface OutputWriters {
  stdout: OutputWriter;
  stderr: OutputWriter;
}

async function write(writer: OutputWriter, text: string): Promise<boolean> {
  try {
    await writer.write(text);
    return true;
  } catch {
    return false;
  }
}

function interruptedError(): OperationError {
  return new OperationError("interrupted", "Interrupted", { exitCode: 130 });
}

function abandoned(writers: OutputWriters): boolean {
  return writers.stdout.abortedPending || writers.stderr.abortedPending;
}

async function emitFailure(
  diagnostic: Diagnostic,
  json: boolean,
  writers: OutputWriters,
  exitCode: number,
  reason?: string,
  isInterrupted: () => boolean = () => false
): Promise<CliResult> {
  const text = json ? jsonDiagnostic(diagnostic) : humanDiagnostic(diagnostic);
  const written = await write(json ? writers.stdout : writers.stderr, text);

  // A genuine SIGINT during diagnostics/recovery owns the exit even when the
  // selected stream failed part-way through the write.
  if (isInterrupted()) {
    return {
      exitCode: 130,
      error_type: "interrupted",
      ...(abandoned(writers) ? { abandonedOutput: true } : {}),
    };
  }

  // A primary stdout failure is exit 1 and never gets a replacement document.
  if (json && !written) return { exitCode: 1 };

  // A failing stderr leaves the selected caller/backend exit intact.
  return { exitCode, error_type: diagnostic.error_type, ...(reason ? { reason } : {}) };
}

async function runInvocation(
  invocation: Invocation,
  deps: CliDeps,
  writers: OutputWriters
): Promise<CliResult> {
  switch (invocation.kind) {
    case "root-help":
      return (await write(writers.stdout, `${rootHelp(deps.registry)}\n`))
        ? { exitCode: 0 }
        : { exitCode: 1 };
    case "version":
      return (await write(writers.stdout, `${versionText()}\n`)) ? { exitCode: 0 } : { exitCode: 1 };
    case "command-help":
      return (await write(writers.stdout, `${commandHelp(invocation.spec!)}\n`))
        ? { exitCode: 0 }
        : { exitCode: 1 };
    case "operation": {
      const spec = invocation.spec!;
      const controller = new AbortController();
      let interrupted = false;
      const onSigint = (): void => {
        interrupted = true;
        controller.abort();
        // Abandon a blocked stdout/stderr write so a full pipe cannot keep
        // the process alive after SIGINT. Normal successful writes still
        // await their callback and drain normally.
        writers.stdout.abortPending();
        writers.stderr.abortPending();
      };
      process.once("SIGINT", onSigint);

      try {
        const context = { ...resolveContext(deps.env), signal: controller.signal };
        const binding = spec.binding;
        const result = binding.execute
          ? await binding.execute(invocation.input, context)
          : await runOperation(binding.operation, invocation.input as never, context);

        const text = invocation.json ? JSON.stringify(result, null, 2) : binding.render(result);

        // SIGINT before the first stdout byte: one interrupted diagnostic if
        // the selected stream still works, otherwise the interruption owns 130.
        if (interrupted) {
          if (writers.stdout.writeAttempted) {
            return { exitCode: 130, error_type: "interrupted", abandonedOutput: abandoned(writers) };
          }
          return await emitFailure(
            diagnosticFor(interruptedError()),
            invocation.json,
            writers,
            130,
            undefined,
            () => interrupted
          );
        }

        const written = await write(writers.stdout, `${text}\n`);
        if (interrupted) {
          // SIGINT during/after output is quiet: never append a replacement.
          return {
            exitCode: 130,
            error_type: "interrupted",
            ...(abandoned(writers) ? { abandonedOutput: true } : {}),
          };
        }
        return written ? { exitCode: 0 } : { exitCode: 1 };
      } catch (error) {
        if (interrupted) {
          if (writers.stdout.writeAttempted) {
            return {
              exitCode: 130,
              error_type: "interrupted",
              ...(abandoned(writers) ? { abandonedOutput: true } : {}),
            };
          }
          return await emitFailure(
            diagnosticFor(interruptedError()),
            invocation.json,
            writers,
            130,
            undefined,
            () => interrupted
          );
        }
        const tagged = tagOperationError(error);
        return await emitFailure(
          diagnosticFor(tagged),
          invocation.json,
          writers,
          tagged.exitCode,
          undefined,
          () => interrupted
        );
      } finally {
        process.removeListener("SIGINT", onSigint);
      }
    }
  }
}

export async function runCli(argv: readonly string[], deps: CliDeps): Promise<CliResult> {
  const writers: OutputWriters = {
    stdout: new OutputWriter(deps.stdout),
    stderr: new OutputWriter(deps.stderr),
  };

  let invocation: Invocation;
  try {
    invocation = parseInvocation(argv, deps.registry);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    const usage = new OperationError("usage", error.message, { exitCode: 2 });
    return emitFailure(diagnosticFor(usage), error.json, writers, 2, error.reason);
  }

  try {
    return await runInvocation(invocation, deps, writers);
  } catch (error) {
    const tagged = tagOperationError(error);
    return emitFailure(diagnosticFor(tagged), invocation.json, writers, tagged.exitCode);
  }
}
