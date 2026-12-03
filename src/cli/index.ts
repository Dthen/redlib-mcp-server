#!/usr/bin/env node

import { buildRegistry } from "./declaration.js";
import { runCli } from "./main.js";

async function main(): Promise<void> {
  const registry = buildRegistry();
  const result = await runCli(process.argv.slice(2), {
    registry,
    env: process.env,
    stdout: process.stdout,
    stderr: process.stderr,
  });
  process.exitCode = result.exitCode;
  if (result.abandonedOutput && result.exitCode === 130) {
    // A full pipe can keep an abandoned write handle alive indefinitely. The
    // owned request is already settled; release the process without draining.
    process.exit(130);
  }
}

main().catch(() => {
  process.stderr.write("redlib: internal: Unexpected internal failure\n");
  process.exitCode = 1;
});
