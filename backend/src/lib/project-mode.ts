const PROJECT_MODES = new Set(["development", "operations"]);

/** Parse optional project mode: omit → undefined; null/"" → null; valid → mode. */
export function parseProjectMode(
  raw: unknown,
  opts: { required?: boolean } = {},
):
  | { ok: true; mode: "development" | "operations" | null | undefined }
  | { ok: false } {
  if (raw === undefined) {
    if (opts.required) return { ok: false };
    return { ok: true, mode: undefined };
  }
  if (raw === null || raw === "") return { ok: true, mode: null };
  if (typeof raw === "string" && PROJECT_MODES.has(raw)) {
    return { ok: true, mode: raw as "development" | "operations" };
  }
  return { ok: false };
}
