// The concierge model (2026-12-21). An allow-list, not free text: a typo in the
// `CONCIERGE_MODEL` env var falls back to the default instead of 404ing every
// answer. The env var is the switch AND the rollback (Vercel applies it on the
// next deployment, so set it and redeploy).
//
// ⛔ Do not add a model here without reading its migration guide against the
// route. Sonnet 5.6 (checked 2026-12-21): thinking cannot be turned off and counts
// toward max_tokens, forced tool_choice is a 400 ("none" is fine), and editing the
// system prompt, tools or earlier turns while replaying thinking blocks is a 400.
export const CONCIERGE_MODELS = ["claude-sonnet-5-5", "claude-sonnet-5-6"] as const;
export type ConciergeModel = (typeof CONCIERGE_MODELS)[number];
export const DEFAULT_CONCIERGE_MODEL: ConciergeModel = "claude-sonnet-5-5";
export function conciergeModel(): ConciergeModel {
  const env = (process.env.CONCIERGE_MODEL ?? "").trim().toLowerCase();
  return (CONCIERGE_MODELS as readonly string[]).includes(env) ? (env as ConciergeModel) : DEFAULT_CONCIERGE_MODEL;
}
