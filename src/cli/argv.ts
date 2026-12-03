import { parseArgs } from "node:util";
import {
  findDeclaredFlag,
  specAcceptsFlag,
} from "./declaration.js";
import type { CliRegistry, CommandSpec, FlagSpec } from "./declaration.js";

/**
 * Argument scanning and schema validation.
 *
 * Phase 1 is declaration-wide: a value flag consumes its candidate even when
 * the flag is inapplicable or ambiguous; `--` always terminates recognition;
 * unknown options never consume a candidate. Phase 2 recognises only
 * implemented commands and checks option applicability before management
 * output. Phase 3 converts limits and validates with the shared schema.
 *
 * `parseArgs` supplies tokenisation (`tokens:true`, `allowNegative:false`) and
 * a final strict parse gate; the declaration-aware scan enforces the contract
 * rules and their typed `reason` tags so failures keep a test-visible origin
 * instead of a message-derived class.
 */

export type InvocationKind = "root-help" | "version" | "command-help" | "operation";

export interface Invocation {
  kind: InvocationKind;
  json: boolean;
  spec?: CommandSpec;
  input?: unknown;
}

export class UsageError extends Error {
  readonly reason: string;
  readonly json: boolean;

  constructor(message: string, reason: string, json = false) {
    super(message);
    this.name = "UsageError";
    this.reason = reason;
    this.json = json;
  }
}

interface ScanIssue {
  reason: string;
  message: string;
  flagName?: string;
  hardSyntax?: boolean;
}

interface ProvidedFlag {
  name: string;
  value: string | boolean;
  flag: FlagSpec;
}

interface ParseArgsToken {
  kind: "option" | "positional" | "option-terminator";
  name?: string;
  rawName?: string;
  index: number;
  value?: string;
  inlineValue?: boolean;
}

function optionConfig(registry: CliRegistry): Record<string, { type: "string" | "boolean"; short?: string }> {
  const options: Record<string, { type: "string" | "boolean"; short?: string }> = {
    json: { type: "boolean" },
    help: { type: "boolean", short: "h" },
    version: { type: "boolean" },
  };
  for (const declaration of registry.declarations) {
    for (const flag of declaration.flags) {
      if (flag.kind === "value") {
        options[flag.name] = { type: "string" };
      } else {
        options[flag.positive] = { type: "boolean" };
        options[flag.negative] = { type: "boolean" };
      }
    }
  }
  return options;
}

function displayName(property: string, spec: CommandSpec): string {
  const operand = spec.operands.find((candidate) => candidate.property === property);
  if (operand) return operand.name;
  const flag = spec.flags.find((candidate) => candidate.property === property);
  if (flag) return flag.kind === "value" ? `--${flag.name}` : `--${flag.positive}`;
  return `--${property}`;
}

function nextOperand(spec: CommandSpec, index: number): string | undefined {
  return spec.operands[index]?.name;
}

function strictParseGate(argv: readonly string[], registry: CliRegistry, json: boolean): void {
  try {
    parseArgs({
      args: [...argv],
      options: optionConfig(registry),
      strict: true,
      allowPositionals: true,
      tokens: true,
      allowNegative: false,
    });
  } catch {
    // Reached only if the declaration-aware scan and parseArgs disagree.
    throw new UsageError("Invalid command line", "parse", json);
  }
}

export function parseInvocation(argv: readonly string[], registry: CliRegistry): Invocation {
  const terminatorIndex = argv.indexOf("--");
  const head = terminatorIndex === -1 ? [...argv] : argv.slice(0, terminatorIndex);
  const tail = terminatorIndex === -1 ? [] : argv.slice(terminatorIndex + 1);

  let tokens: ParseArgsToken[];
  try {
    const parsed = parseArgs({
      args: head,
      options: optionConfig(registry),
      strict: false,
      tokens: true,
      allowNegative: false,
    });
    tokens = parsed.tokens as ParseArgsToken[];
  } catch {
    throw new UsageError("Invalid command line", "parse");
  }

  const issues: ScanIssue[] = [];
  const positionals: string[] = [];
  const provided: ProvidedFlag[] = [];
  const seen = new Set<string>();
  let json = false;
  let help = false;
  let version = false;

  for (const token of tokens) {
    if (token.kind === "positional") {
      positionals.push(token.value ?? "");
      continue;
    }
    if (token.kind !== "option") continue;

    const name = token.name ?? "";
    const raw = token.rawName ?? `--${name}`;

    if (name === "json" || name === "help" || name === "version") {
      if (token.value !== undefined) {
        issues.push({
          reason: `boolean-value:${raw}`,
          message: `Option ${raw} does not take a value`,
          hardSyntax: true,
        });
        continue;
      }
      if (name === "json") json = true;
      if (name === "help") help = true;
      if (name === "version") version = true;
      continue;
    }

    const flag = findDeclaredFlag(registry.declarations, name);
    if (!flag) {
      issues.push({
        reason: `unknown-option:${raw}`,
        message: `Unknown option: ${raw}`,
        hardSyntax: true,
      });
      continue;
    }

    if (seen.has(name)) {
      issues.push({
        reason: `duplicate-option:${raw}`,
        message: `Option ${raw} cannot be repeated`,
        flagName: name,
      });
      continue;
    }
    seen.add(name);

    if (registry.valueFlagNames.has(name)) {
      const valueFlag = flag as Extract<FlagSpec, { kind: "value" }>;
      if (token.value === undefined) {
        issues.push({
          reason: `missing-value:${raw}`,
          message: `Option ${raw} requires a value`,
          flagName: name,
        });
        provided.push({ name, value: "", flag: valueFlag });
      } else if (token.inlineValue !== true && token.value.startsWith("-")) {
        issues.push({
          reason: `ambiguous-value:${raw}`,
          message: `Option ${raw} has an ambiguous value; use ${raw}=<value> for a value beginning with '-'`,
          flagName: name,
        });
        provided.push({ name, value: token.value, flag: valueFlag });
      } else {
        provided.push({ name, value: token.value, flag: valueFlag });
      }
      continue;
    }

    const pair = flag as Extract<FlagSpec, { kind: "boolean-pair" }>;
    const counterpart = name === pair.positive ? pair.negative : pair.positive;
    if (seen.has(counterpart)) {
      issues.push({
        reason: `conflicting-boolean:--${pair.positive}`,
        message: `Options --${pair.positive} and --${pair.negative} cannot be combined`,
        flagName: name,
      });
      continue;
    }
    if (token.value !== undefined) {
      issues.push({
        reason: `boolean-value:${raw}`,
        message: `Option ${raw} does not take a value`,
        flagName: name,
        hardSyntax: true,
      });
      continue;
    }
    provided.push({ name, value: name === pair.positive, flag: pair });
  }

  for (const operand of tail) positionals.push(operand);

  const commandName = positionals[0];
  let spec: CommandSpec | undefined;
  if (commandName !== undefined) {
    spec = registry.byName.get(commandName);
  }

  const hardSyntax = issues.find((issue) => issue.hardSyntax);
  if (hardSyntax) throw new UsageError(hardSyntax.message, hardSyntax.reason, json);

  if (commandName !== undefined && spec === undefined) {
    throw new UsageError(`Unknown command: ${commandName}`, `unknown-command:${commandName}`, json);
  }

  const duplicate = issues.find((issue) => issue.reason.startsWith("duplicate-option:") || issue.reason.startsWith("conflicting-boolean:"));
  if (duplicate) throw new UsageError(duplicate.message, duplicate.reason, json);

  const inapplicable = provided.find(
    (entry) => spec === undefined || !specAcceptsFlag(spec, entry.name)
  );
  if (inapplicable) {
    const scope = spec ? spec.id : "this invocation";
    throw new UsageError(
      `Option --${inapplicable.name} is not valid for ${scope}`,
      `inapplicable-option:--${inapplicable.name}`,
      json
    );
  }

  const remaining = issues[0];
  if (remaining) throw new UsageError(remaining.message, remaining.reason, json);

  if (help && version) {
    throw new UsageError("--help and --version cannot be combined", "help-version-conflict", json);
  }
  if (version && commandName !== undefined) {
    throw new UsageError("--version cannot be combined with a command", "version-with-command", json);
  }

  strictParseGate(argv, registry, json);

  if (commandName !== undefined && spec !== undefined) {
    if (help) return { kind: "command-help", json, spec };
    return buildOperation(spec, positionals.slice(1), provided, json);
  }

  if (help) return { kind: "root-help", json };
  if (version) return { kind: "version", json };
  if (argv.length === 0) return { kind: "root-help", json };
  throw new UsageError("A command is required", "missing-command", json);
}

function buildOperation(
  spec: CommandSpec,
  operands: readonly string[],
  provided: readonly ProvidedFlag[],
  json: boolean
): Invocation {
  const requiredCount = spec.operands.filter((operand) => operand.required).length;
  if (operands.length < requiredCount) {
    const missing = nextOperand(spec, operands.length) ?? "operand";
    throw new UsageError(`Missing required operand: ${missing}`, `missing-operand:${missing}`, json);
  }
  if (operands.length > spec.operands.length) {
    const extra = operands[spec.operands.length];
    throw new UsageError(`Unexpected operand: ${extra}`, `extra-operand:${extra}`, json);
  }

  const raw: Record<string, unknown> = {};
  spec.operands.forEach((operand, index) => {
    if (index < operands.length) raw[operand.property] = operands[index];
  });

  for (const entry of provided) {
    if (entry.flag.kind === "boolean-pair") {
      raw[entry.flag.property] = entry.value === true;
      continue;
    }
    if (entry.flag.converter === "limit") {
      const value = String(entry.value);
      const numeric = Number(value);
      if (!/^\d+$/.test(value) || !Number.isFinite(numeric) || !Number.isInteger(numeric) || numeric < 0) {
        throw new UsageError(
          `Invalid --${entry.flag.name}: expected a nonnegative integer`,
          `invalid-limit:--${entry.flag.name}`,
          json
        );
      }
      raw[entry.flag.property] = numeric;
      continue;
    }
    raw[entry.flag.property] = String(entry.value);
  }

  const parsed = spec.schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const property = String(issue?.path[0] ?? "");
    const display = displayName(property, spec);
    throw new UsageError(
      `Invalid ${display}: ${issue?.message ?? "invalid value"}`,
      `schema:${display}`,
      json
    );
  }

  return { kind: "operation", json, spec, input: parsed.data };
}
