import { readFileSync } from "node:fs";

/** Package metadata resolves from both `src/cli/` and `dist/cli/`. */
export function readVersion(): string {
  const url = new URL("../../package.json", import.meta.url);
  const packageJson = JSON.parse(readFileSync(url, "utf8")) as { version?: unknown };
  if (typeof packageJson.version !== "string" || packageJson.version === "") {
    throw new Error("package.json has no version");
  }
  return packageJson.version;
}
