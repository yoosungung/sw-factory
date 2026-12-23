import { describe, expect, it, vi } from "vitest";
import { createAuthRecovery, loginSessionCookie } from "../src/session";

function loginResponse(status: number, cookie?: string): Response {
  const headers = new Headers();
  if (cookie) headers.set("set-cookie", `lt_session=${cookie}; Path=/; HttpOnly`);
  return new Response("{}", { status, headers });
}

describe("loginSessionCookie", () => {
  it("posts credentials and returns lt_session cookie", async () => {
    const fetchImpl = vi.fn(async () => loginResponse(200, "fresh")) as unknown as typeof fetch;
    const cookie = await loginSessionCookie({
      factoryBaseUrl: "http://factory.test/",
      email: "bot@example.com",
      password: "password123",
      fetchImpl,
    });
    expect(cookie).toBe("lt_session=fresh");
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(url).toBe("http://factory.test/api/auth/login");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      email: "bot@example.com",
      password: "password123",
    });
  });

  it("throws on non-200", async () => {
    const fetchImpl = vi.fn(async () => loginResponse(401)) as unknown as typeof fetch;
    await expect(
      loginSessionCookie({
        factoryBaseUrl: "http://factory.test",
        email: "a@b.c",
        password: "x",
        fetchImpl,
      }),
    ).rejects.toThrow(/login failed: 401/);
  });
});

describe("createAuthRecovery", () => {
  const authErr = new Error("tail failed: 401");

  it("replaces config.sessionCookie on 401", async () => {
    const config = { factoryBaseUrl: "http://factory.test", sessionCookie: "lt_session=old" };
    const fetchImpl = vi.fn(async () => loginResponse(200, "new")) as unknown as typeof fetch;
    const recover = createAuthRecovery({
      config,
      email: "a@b.c",
      password: "x",
      fetchImpl,
    });
    expect(await recover(authErr)).toBe(true);
    expect(config.sessionCookie).toBe("lt_session=new");
  });

  it("ignores non-auth errors", async () => {
    const config = { factoryBaseUrl: "http://factory.test", sessionCookie: "lt_session=old" };
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const recover = createAuthRecovery({ config, email: "a@b.c", password: "x", fetchImpl });
    expect(await recover(new Error("tail failed: 500"))).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("throttles login attempts within minIntervalMs", async () => {
    const config = { factoryBaseUrl: "http://factory.test", sessionCookie: "lt_session=old" };
    const fetchImpl = vi.fn(async () => loginResponse(401)) as unknown as typeof fetch;
    let t = 0;
    const recover = createAuthRecovery({
      config,
      email: "a@b.c",
      password: "x",
      fetchImpl,
      minIntervalMs: 60_000,
      now: () => t,
    });
    await expect(recover(authErr)).rejects.toThrow(/login failed/);
    t = 30_000;
    expect(await recover(authErr)).toBe(false);
    t = 61_000;
    await expect(recover(authErr)).rejects.toThrow(/login failed/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
