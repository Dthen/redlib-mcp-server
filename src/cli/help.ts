import { describeField } from "./schema-introspect.js";
import { readVersion } from "./version.js";
import type { CliRegistry, CommandSpec, FlagSpec, OperandSpec } from "./declaration.js";

function fieldSummary(spec: CommandSpec, flag: FlagSpec) {
  const shape = (spec.schema as { shape?: Record<string, any> }).shape ?? {};
  const field = shape[flag.property];
  return field ? describeField(field) : {};
}

function flagLabel(flag: FlagSpec): string {
  if (flag.kind === "boolean-pair") {
    return `--${flag.positive}, --${flag.negative}`;
  }
  return `--${flag.name} <${flag.converter === "limit" ? "number" : "value"}>`;
}

function flagText(spec: CommandSpec, flag: FlagSpec): string {
  const summary = fieldSummary(spec, flag);
  let description = summary.description ?? "";
  if (flag.kind === "boolean-pair") {
    return [description, "use the negative form to disable"].filter(Boolean).join("; ") + ".";
  }
  const defaultValue = summary.defaultValue;
  if (defaultValue !== undefined) {
    const inline = `default: ${String(defaultValue)}`;
    // MCP descriptions include defaults; keep the CLI's schema-derived one.
    description = description.replace(` (${inline})`, "")
      .replace(`, ${inline})`, ")").replace(`; ${inline})`, ")");
  }
  if (flag.name === "feed") description = description.replace(" (default Reddit front page)", "");
  const parts: string[] = [];
  if (description) parts.push(description);
  if (summary.options && summary.options.length > 0) {
    const choices = summary.options.join(", ");
    if (description.endsWith(` (${choices})`)) parts[0] = description.slice(0, -choices.length - 3);
    parts.push(`Choices: ${choices}.`);
  }
  if (defaultValue !== undefined) {
    parts.push(`Default: ${String(defaultValue)}.`);
  }
  return parts.join(" ");
}

function operandLine(operand: OperandSpec): string {
  return `  ${operand.name}  ${operand.description}`;
}

export function rootHelp(registry: CliRegistry): string {
  const width = Math.max(...registry.specs.map((spec) => spec.id.length)) + 2;
  const commandLines = registry.specs.map(
    (spec) => `  ${spec.id.padEnd(width)}${spec.summary}`
  );

  return [
    "Usage: redlib <command> [options]",
    "",
    "Commands:",
    ...commandLines,
    "",
    "Common options:",
    "  --json  Write one JSON document.",
    "  --help, -h  Show help. See redlib <command> --help.",
    "  --version  Show the version (root only).",
    "",
    "Environment:",
    "  REDLIB_URL  Redlib URL (default: http://localhost:8080).",
    "  REDLIB_PUBLIC_URL  Link base (default: https://www.reddit.com).",
    "",
    "Exit codes:",
    "  0  Success, help or version.",
    "  1  Request, parse or output failure.",
    "  2  Usage or configuration failure.",
    "  130  Interrupted (Ctrl+C).",
    "",
    "Examples:",
    "  redlib search-posts rust --limit 5 --json",
  ].join("\n");
}

export function commandHelp(spec: CommandSpec): string {
  const usageOperands = spec.operands
    .map((operand) => (operand.required ? ` ${operand.name}` : ` [${operand.name}]`))
    .join("");
  const lines = [
    `Usage: redlib ${spec.id}${usageOperands} [options]`,
    "",
    spec.description,
  ];

  if (spec.operands.length > 0) {
    lines.push("", "Operands:", ...spec.operands.map(operandLine));
  }

  const operational = spec.flags.map((flag) => `  ${flagLabel(flag)}  ${flagText(spec, flag)}`);
  lines.push(
    "",
    "Options:",
    ...operational,
    "  --json  Write one JSON document.",
    "  --help, -h  Show help."
  );
  return lines.join("\n");
}

export function versionText(): string {
  return `redlib ${readVersion()}`;
}
