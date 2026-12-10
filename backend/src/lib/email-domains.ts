const DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/** Normalize a registerable email host (no @). Returns null if invalid. */
export function normalizeEmailDomain(raw: string): string | null {
  let d = raw.trim().toLowerCase();
  if (d.startsWith("@")) d = d.slice(1);
  if (!d || d.includes("@") || /\s/.test(d)) return null;
  if (!DOMAIN_RE.test(d)) return null;
  return d;
}

export function emailDomainOf(email: string): string | null {
  const at = email.lastIndexOf("@");
  if (at < 0) return null;
  return normalizeEmailDomain(email.slice(at + 1));
}

export function normalizeDomainList(domains: unknown): string[] | { error: "invalid_input" } {
  if (!Array.isArray(domains)) return { error: "invalid_input" };
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of domains) {
    if (typeof item !== "string") return { error: "invalid_input" };
    const d = normalizeEmailDomain(item);
    if (!d) return { error: "invalid_input" };
    if (seen.has(d)) continue;
    seen.add(d);
    out.push(d);
  }
  return out;
}
