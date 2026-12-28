/**
 * Claude calls for Cheatcode, with a per-run spend cap.
 *
 *   Haiku 5.5  per-query intent classifier (cheap; dozens per run)
 *   Opus 5.6   drafts (a handful per run)
 *
 * Both use structured outputs (output_config.format from a zod schema), so a
 * draft is schema-valid or the call returns null; there is no hand-parsing of
 * fenced JSON. Opus runs with the server-side refusal fallback ("default"
 * routing); Haiku 5.5 has none. Every failure (missing key, timeout, refusal,
 * schema miss) returns null, and the caller persists the opportunity without
 * a draft so it is still seen.
 */

import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import * as z from 'zod/v4';

export const CLASSIFIER_MODEL = 'claude-haiku-5-5';
export const DRAFT_MODEL = 'claude-opus-5-6';

/** USD per million tokens (cacheWrite: 5-minute cache). Haiku 5.5's rates are for prompts up to 100K. */
const PRICE_PER_M: Record<string, { input: number; cacheWrite: number; cacheRead: number; output: number }> = {
  [CLASSIFIER_MODEL]: { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 },
  [DRAFT_MODEL]: { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 },
};

/** input_tokens leaves out whatever was written to or read from the cache. */
type Usage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
};

/**
 * Per-run limits: Claude spend, and wall clock. stopAt is when every call
 * must have returned so the run can persist and record itself inside the
 * function's 300s; draft timeouts are clamped to it.
 */
export class SpendBudget {
  private spent = 0;
  constructor(
    private readonly capUsd = 2.5,
    private readonly stopAt = Number.POSITIVE_INFINITY,
  ) {}
  msLeft() {
    return this.stopAt - Date.now();
  }
  add(model: string, usage: Usage) {
    // A fallback can answer on another model; price unknowns at the draft rate.
    const p = PRICE_PER_M[model] ?? PRICE_PER_M[DRAFT_MODEL];
    this.spent +=
      (usage.input_tokens * p.input +
        (usage.cache_creation_input_tokens ?? 0) * p.cacheWrite +
        (usage.cache_read_input_tokens ?? 0) * p.cacheRead +
        usage.output_tokens * p.output) /
      1_000_000;
  }
  exceeded() {
    return this.spent >= this.capUsd;
  }
  spentUsd() {
    return this.spent;
  }
}

/** Stops that leave no whole, schema-checked answer. */
const UNUSABLE = new Set<string>(['refusal', 'max_tokens', 'schema_enforcement_failed']);

let client: Anthropic | null = null;
function anthropic(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY not set');
  client ??= new Anthropic({ maxRetries: 1 });
  return client;
}

type JsonSchema = { enum?: unknown[]; properties?: Record<string, JsonSchema>; items?: JsonSchema };

/**
 * The SDK's zod helper turns a list of allowed values into a remark in the
 * description, which the model may ignore; the API itself does enforce
 * `enum`. This puts the lists back.
 */
export function withEnums<F extends { schema: Record<string, unknown> }>(format: F, zodSchema: z.ZodType): F {
  const walk = (out: JsonSchema | undefined, from: JsonSchema | undefined) => {
    if (!out || !from) return;
    if (from.enum) out.enum = from.enum;
    for (const [k, v] of Object.entries(from.properties ?? {})) walk(out.properties?.[k], v);
    walk(out.items, from.items);
  };
  walk(format.schema as JsonSchema, z.toJSONSchema(zodSchema) as JsonSchema);
  return format;
}

/** Classifier call: Haiku 5.5, low effort, schema-checked output. */
export async function classifyJson<S extends z.ZodType>(args: {
  system: string;
  user: string;
  schema: S;
  budget: SpendBudget;
}): Promise<z.infer<S> | null> {
  try {
    const res = await anthropic().messages.parse(
      {
        model: CLASSIFIER_MODEL,
        max_tokens: 4000,
        system: [{ type: 'text', text: args.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: args.user }],
        output_config: { effort: 'low', format: withEnums(zodOutputFormat(args.schema), args.schema) },
      },
      { timeout: 45_000 },
    );
    args.budget.add(res.model, res.usage);
    if (UNUSABLE.has(res.stop_reason ?? '')) return null;
    return (res.parsed_output as z.infer<S> | null) ?? null;
  } catch (err) {
    console.error('[cheatcode] classify call failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Draft call: Opus 5.6, medium effort, refusal fallback on, schema-checked output. */
export async function draftJson<S extends z.ZodType>(args: {
  system: string;
  user: string;
  schema: S;
  budget: SpendBudget;
}): Promise<z.infer<S> | null> {
  // No retry, and never past the run's stop time: a 120s call retried once
  // could outlive the function and lose the run record.
  const timeout = Math.min(120_000, args.budget.msLeft());
  if (timeout < 20_000) return null;
  try {
    const res = await anthropic().beta.messages.parse(
      {
        model: DRAFT_MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: [{ type: 'text', text: args.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: args.user }],
        output_config: { effort: 'medium', format: betaZodOutputFormat(args.schema) },
      },
      { timeout, maxRetries: 0 },
    );
    args.budget.add(res.model, res.usage);
    if (UNUSABLE.has(res.stop_reason ?? '')) return null;
    return (res.parsed_output as z.infer<S> | null) ?? null;
  } catch (err) {
    console.error('[cheatcode] draft call failed:', err instanceof Error ? err.message : err);
    return null;
  }
}
