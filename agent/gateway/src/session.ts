/** POST /api/auth/login → `lt_session=…` for gateway polling. */
export async function loginSessionCookie(opts: {
  factoryBaseUrl: string;
  email: string;
  password: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const fetchFn = opts.fetchImpl ?? fetch;
  const base = opts.factoryBaseUrl.replace(/\/$/, "");
  const res = await fetchFn(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: opts.email, password: opts.password }),
  });
  if (!res.ok) throw new Error(`login failed: ${res.status}`);
  const match = /lt_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "");
  if (!match) throw new Error("login ok but no lt_session cookie");
  return `lt_session=${match[1]}`;
}

/** On HTTP 401 from Worker, re-login and swap `config.sessionCookie` in place (throttled). */
export function createAuthRecovery(opts: {
  config: { factoryBaseUrl: string; sessionCookie: string };
  email: string;
  password: string;
  fetchImpl?: typeof fetch;
  minIntervalMs?: number;
  now?: () => number;
}): (err: unknown) => Promise<boolean> {
  const minIntervalMs = opts.minIntervalMs ?? 60_000;
  const now = opts.now ?? Date.now;
  let lastAttempt: number | null = null;

  return async (err) => {
    if (!(err instanceof Error) || !/failed: 401$/.test(err.message)) return false;
    const t = now();
    if (lastAttempt !== null && t - lastAttempt < minIntervalMs) return false;
    lastAttempt = t;
    opts.config.sessionCookie = await loginSessionCookie({
      factoryBaseUrl: opts.config.factoryBaseUrl,
      email: opts.email,
      password: opts.password,
      fetchImpl: opts.fetchImpl,
    });
    return true;
  };
}
