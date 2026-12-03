import { ZodDefault, ZodEnum } from "zod";
import type { z } from "zod";

/** Bounded field description for help; no fixed-depth unwrap. */
export interface FieldSummary {
  description?: string;
  options?: readonly string[];
  defaultValue?: unknown;
}

export function describeField(schema: z.ZodType<any>): FieldSummary {
  let node: any = schema;
  for (let depth = 0; depth < 4 && node && typeof node.unwrap === "function"; depth += 1) {
    node = node.unwrap();
  }

  const summary: FieldSummary = {};
  const description = (schema as { description?: unknown }).description;
  if (typeof description === "string") summary.description = description;

  if (node instanceof ZodEnum) summary.options = [...node.options].map(String);
  // `.def.defaultValue` exists only on ZodDefault; reading it from an
  // optional enum would be wrong.
  if (schema instanceof ZodDefault) summary.defaultValue = schema.def.defaultValue;

  return summary;
}
