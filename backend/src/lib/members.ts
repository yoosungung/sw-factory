const MEMBER_LANES = new Set(["pm", "ta", "qa", "aa", "km", "developer", "mm"]);
const AGENT_TYPES = new Set(["human", "sessions"]);

/** Parse optional lane: omit → undefined; null/"" → null; valid string → lane. */
export function parseLane(
  raw: unknown,
  opts: { required?: boolean } = {},
): { ok: true; lane: string | null | undefined } | { ok: false } {
  if (raw === undefined) {
    if (opts.required) return { ok: false };
    return { ok: true, lane: undefined };
  }
  if (raw === null || raw === "") return { ok: true, lane: null };
  if (typeof raw === "string" && MEMBER_LANES.has(raw)) return { ok: true, lane: raw };
  return { ok: false };
}

export function parseAgentType(
  raw: unknown,
  opts: { required?: boolean } = {},
): { ok: true; agent_type: "human" | "sessions" | undefined } | { ok: false } {
  if (raw === undefined) {
    if (opts.required) return { ok: false };
    return { ok: true, agent_type: undefined };
  }
  if (typeof raw === "string" && AGENT_TYPES.has(raw)) {
    return { ok: true, agent_type: raw as "human" | "sessions" };
  }
  return { ok: false };
}
