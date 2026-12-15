import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import app from "../src/index";
import {
  baseMime,
  contentDispositionForMime,
  isInlineViewableMime,
} from "../src/lib/file-disposition";
import { extractMentionHandles } from "../src/lib/mentions";

type Json = Record<string, unknown>;

async function request(
  path: string,
  init: RequestInit = {},
  cookie?: string,
): Promise<{ status: number; json: Json; headers: Headers }> {
  const headers = new Headers(init.headers);
  if (cookie) headers.set("Cookie", cookie);
  if (init.body && !headers.has("Content-Type") && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  const req = new Request(`http://example.com${path}`, { ...init, headers });
  const ctx = createExecutionContext();
  const res = await app.fetch(req, env, ctx);
  await waitOnExecutionContext(ctx);
  const text = await res.text();
  let json: Json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json, headers: res.headers };
}

function cookieFrom(headers: Headers): string {
  const set = headers.get("Set-Cookie") ?? "";
  const m = /lt_session=[^;]+/.exec(set);
  return m?.[0] ?? "";
}

async function ensureExampleDomainAllowed() {
  const existing = await env.DB.prepare(
    `SELECT 1 AS ok FROM client_email_domains WHERE domain = 'example.com' LIMIT 1`,
  ).first();
  if (existing) return;

  const ownerId = crypto.randomUUID();
  const clientId = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, email, password_hash, name, is_admin, email_verified_at, created_at)
       VALUES (?, ?, 'x', 'DomainBootstrap', 1, ?, ?)`,
    ).bind(ownerId, `domain_boot_${ownerId}@example.com`, now, now),
    env.DB.prepare(
      `INSERT INTO clients (id, name, description, created_by, created_at) VALUES (?, 'Domain Boot', '', ?, ?)`,
    ).bind(clientId, ownerId, now),
    env.DB.prepare(
      `INSERT INTO client_members (client_id, user_id, role) VALUES (?, ?, 'owner')`,
    ).bind(clientId, ownerId),
    env.DB.prepare(
      `INSERT INTO client_email_domains (client_id, domain) VALUES (?, 'example.com')`,
    ).bind(clientId),
  ]);
}

async function verifyLatestToken(userId: string) {
  const row = await env.DB.prepare(
    `SELECT token FROM email_verification_tokens WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`,
  )
    .bind(userId)
    .first<{ token: string }>();
  expect(row?.token).toBeTruthy();
  const res = await request("/api/auth/verify", {
    method: "POST",
    body: JSON.stringify({ token: row!.token }),
  });
  expect(res.status).toBe(200);
  return cookieFrom(res.headers);
}

async function register(name: string, opts: { admin?: boolean } = {}) {
  await ensureExampleDomainAllowed();
  const email = `${name.toLowerCase()}_${crypto.randomUUID()}@example.com`;
  const res = await request("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ email, password: "password123", name }),
  });
  expect(res.status).toBe(201);
  expect(res.json.pending_verification).toBe(true);
  expect(cookieFrom(res.headers)).toBe("");
  const user = res.json.user as Json;
  expect(user.is_admin).toBe(false);
  if (opts.admin) {
    await env.DB.prepare(`UPDATE users SET is_admin = 1 WHERE id = ?`).bind(user.id).run();
  }
  const cookie = await verifyLatestToken(user.id as string);
  return { cookie, email, userId: user.id as string };
}

async function createClient(cookie: string, name?: string) {
  const uniqueName = name ?? `Acme_${crypto.randomUUID().slice(0, 8)}`;
  const res = await request(
    "/api/clients",
    { method: "POST", body: JSON.stringify({ name: uniqueName, description: "org" }) },
    cookie,
  );
  expect(res.status).toBe(201);
  return (res.json.client as Json).id as string;
}

describe("health", () => {
  it("returns ok", async () => {
    const res = await request("/api/health");
    expect(res.status).toBe(200);
    expect(res.json.ok).toBe(true);
  });
});

describe("auth", () => {
  it("rejects register when email domain is not allowed on any Space", async () => {
    const res = await request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        email: `stranger_${crypto.randomUUID()}@not-allowed.test`,
        password: "password123",
        name: "Stranger",
      }),
    });
    expect(res.status).toBe(403);
    expect(res.json.error).toBe("domain_not_allowed");
  });

  it("registers pending, blocks login until verify, then joins matching Spaces", async () => {
    await ensureExampleDomainAllowed();
    const owner = await register("DomainOwner", { admin: true });
    const clientA = await createClient(owner.cookie, "Acme A");
    const clientB = await createClient(owner.cookie, "Acme B");
    await request(
      `/api/clients/${clientA}/email-domains`,
      { method: "PUT", body: JSON.stringify({ domains: ["didim.com"] }) },
      owner.cookie,
    );
    await request(
      `/api/clients/${clientB}/email-domains`,
      { method: "PUT", body: JSON.stringify({ domains: ["didim.com", "example.com"] }) },
      owner.cookie,
    );

    const email = `join_${crypto.randomUUID()}@didim.com`;
    const pending = await request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password: "password123", name: "Joiner" }),
    });
    expect(pending.status).toBe(201);
    expect(pending.json.pending_verification).toBe(true);
    expect(cookieFrom(pending.headers)).toBe("");

    const loginBlocked = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password: "password123" }),
    });
    expect(loginBlocked.status).toBe(403);
    expect(loginBlocked.json.error).toBe("email_unverified");

    const userId = (pending.json.user as Json).id as string;
    const cookie = await verifyLatestToken(userId);

    const membersA = await request(`/api/clients/${clientA}/members`, {}, owner.cookie);
    const membersB = await request(`/api/clients/${clientB}/members`, {}, owner.cookie);
    const idsA = ((membersA.json.members as Json[]) ?? []).map((m) => m.user_id);
    const idsB = ((membersB.json.members as Json[]) ?? []).map((m) => m.user_id);
    expect(idsA).toContain(userId);
    expect(idsB).toContain(userId);

    const me = await request("/api/auth/me", {}, cookie);
    expect(me.status).toBe(200);
    expect((me.json.user as Json).email).toBe(email);
  });

  it("forgot-password emails reset token and reset-password updates login", async () => {
    const user = await register("ResetMe");
    const forgotUnknown = await request("/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email: "nobody@example.com" }),
    });
    expect(forgotUnknown.status).toBe(200);
    expect(forgotUnknown.json.ok).toBe(true);
    expect(forgotUnknown.json.reset_token).toBeUndefined();

    const forgot = await request("/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email: user.email }),
    });
    expect(forgot.status).toBe(200);
    expect(forgot.json.ok).toBe(true);
    const resetToken = forgot.json.reset_token as string;
    expect(resetToken).toBeTruthy();

    const bad = await request("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ token: resetToken, new_password: "short" }),
    });
    expect(bad.status).toBe(400);

    const reset = await request("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ token: resetToken, new_password: "newpassword99" }),
    });
    expect(reset.status).toBe(200);
    expect(reset.json.ok).toBe(true);
    expect(cookieFrom(reset.headers)).toBe("");

    const oldLogin = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: user.email, password: "password123" }),
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: user.email, password: "newpassword99" }),
    });
    expect(newLogin.status).toBe(200);
  });

  it("owner can replace email domains; members can list", async () => {
    const owner = await register("DomOwner", { admin: true });
    const member = await register("DomMember");
    const clientId = await createClient(owner.cookie, "Domain Space");
    await request(
      `/api/clients/${clientId}/members`,
      {
        method: "POST",
        body: JSON.stringify({ user_id: member.userId, role: "member" }),
      },
      owner.cookie,
    );

    const forbidden = await request(
      `/api/clients/${clientId}/email-domains`,
      { method: "PUT", body: JSON.stringify({ domains: ["didim.com"] }) },
      member.cookie,
    );
    expect(forbidden.status).toBe(403);

    const put = await request(
      `/api/clients/${clientId}/email-domains`,
      { method: "PUT", body: JSON.stringify({ domains: ["Didim.COM", "askwho.net", "didim.com"] }) },
      owner.cookie,
    );
    expect(put.status).toBe(200);
    expect(put.json.domains).toEqual(["didim.com", "askwho.net"]);

    const listed = await request(`/api/clients/${clientId}/email-domains`, {}, member.cookie);
    expect(listed.status).toBe(200);
    expect(listed.json.domains).toEqual(["askwho.net", "didim.com"]);
  });

  it("registers, me, logout", async () => {
    const { cookie, email } = await register("Ada");

    const me = await request("/api/auth/me", {}, cookie);
    expect(me.status).toBe(200);
    expect((me.json.user as Json).email).toBe(email);

    const logout = await request("/api/auth/logout", { method: "POST" }, cookie);
    expect(logout.status).toBe(200);

    const me2 = await request("/api/auth/me", {}, cookie);
    expect(me2.status).toBe(401);
  });

  it("rejects bad login", async () => {
    const res = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "nope@example.com", password: "wrongpass" }),
    });
    expect(res.status).toBe(401);
  });

  it("soft-deletes account, blocks login/me/search, reactivates same id on register+verify", async () => {
    const a = await register("LeaveSearchAdmin", { admin: true });
    const leaver = await register("LeaveMe");
    const leaveId = leaver.userId;

    const left = await request("/api/users/me", { method: "DELETE" }, leaver.cookie);
    expect(left.status).toBe(200);
    expect(left.json.ok).toBe(true);

    const meGone = await request("/api/auth/me", {}, leaver.cookie);
    expect(meGone.status).toBe(401);

    const loginBlocked = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: leaver.email, password: "password123" }),
    });
    expect(loginBlocked.status).toBe(401);

    const search = await request(
      `/api/users/search?q=${encodeURIComponent(leaver.email.slice(0, 8))}`,
      {},
      a.cookie,
    );
    expect(search.status).toBe(200);
    const ids = ((search.json.users as Json[]) ?? []).map((u) => u.id);
    expect(ids).not.toContain(leaveId);

    const adminList = await request("/api/admin/users", {}, a.cookie);
    expect(adminList.status).toBe(200);
    const adminIds = ((adminList.json.users as Json[]) ?? []).map((u) => u.id);
    expect(adminIds).not.toContain(leaveId);

    const pending = await request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        email: leaver.email,
        password: "password999",
        name: "LeaveMeAgain",
      }),
    });
    expect(pending.status).toBe(201);
    expect((pending.json.user as Json).id).toBe(leaveId);
    expect(pending.json.pending_verification).toBe(true);

    const cookie = await verifyLatestToken(leaveId);
    const me = await request("/api/auth/me", {}, cookie);
    expect(me.status).toBe(200);
    expect((me.json.user as Json).id).toBe(leaveId);
    expect((me.json.user as Json).name).toBe("LeaveMeAgain");

    const loginOk = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: leaver.email, password: "password999" }),
    });
    expect(loginOk.status).toBe(200);
  });

  it("rejects soft-delete when caller is the last platform admin", async () => {
    const only = await register("SoleAdmin", { admin: true });
    const admins = await env.DB.prepare(
      `SELECT id FROM users WHERE is_admin = 1 AND deleted_at IS NULL`,
    ).all<{ id: string }>();
    for (const row of admins.results ?? []) {
      if (row.id !== only.userId) {
        await env.DB.prepare(`UPDATE users SET is_admin = 0 WHERE id = ?`).bind(row.id).run();
      }
    }
    const denied = await request("/api/users/me", { method: "DELETE" }, only.cookie);
    expect(denied.status).toBe(400);
    expect(denied.json.error).toBe("last_admin");
  });
});

describe("clients", () => {
  it("CRUD with membership and project linkage", async () => {
    const a = await register("Alice", { admin: true });
    const b = await register("Bob");

    const created = await request(
      "/api/clients",
      { method: "POST", body: JSON.stringify({ name: "Acme Corp" }) },
      a.cookie,
    );
    expect(created.status).toBe(201);
    const clientId = (created.json.client as Json).id as string;

    const denied = await request(`/api/clients/${clientId}`, {}, b.cookie);
    expect(denied.status).toBe(403);

    const listed = await request("/api/clients", {}, a.cookie);
    expect(listed.status).toBe(200);
    expect((listed.json.clients as Json[]).some((c) => c.id === clientId)).toBe(true);

    const projDenied = await request(
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({ name: "Secret", client_id: clientId }),
      },
      b.cookie,
    );
    expect(projDenied.status).toBe(403);

    const proj = await request(
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({ name: "Website", client_id: clientId }),
      },
      a.cookie,
    );
    expect(proj.status).toBe(201);
    expect((proj.json.project as Json).client_id).toBe(clientId);

    const underClient = await request(`/api/clients/${clientId}/projects`, {}, a.cookie);
    expect(underClient.status).toBe(200);
    expect((underClient.json.projects as Json[]).length).toBe(1);

    const missingClient = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "NoClient" }) },
      a.cookie,
    );
    expect(missingClient.status).toBe(400);
  });
});

describe("projects and tickets", () => {
  it("enforces membership and supports CRUD, kanban, timeline", async () => {
    const a = await register("Alice", { admin: true });
    const b = await register("Bob");
    const clientId = await createClient(a.cookie);

    const created = await request(
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({ name: "Alpha", description: "d", client_id: clientId }),
      },
      a.cookie,
    );
    expect(created.status).toBe(201);
    const projectId = (created.json.project as Json).id as string;

    const denied = await request(`/api/projects/${projectId}`, {}, b.cookie);
    expect(denied.status).toBe(403);

    const t = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({ title: "Task 1", type: "task", status: "backlog" }),
      },
      a.cookie,
    );
    expect(t.status).toBe(201);
    const ticketId = (t.json.ticket as Json).id as string;

    const forbidden = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "Nope", type: "task" }) },
      b.cookie,
    );
    expect(forbidden.status).toBe(403);

    const patched = await request(
      `/api/tickets/${ticketId}`,
      { method: "PATCH", body: JSON.stringify({ status: "done", sort_order: 0 }) },
      a.cookie,
    );
    expect(patched.status).toBe(200);
    expect((patched.json.ticket as Json).status).toBe("done");

    const ms = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "M1",
          type: "milestone",
          status: "backlog",
          date_from: "2026-09-01",
          date_to: "2026-09-30",
        }),
      },
      a.cookie,
    );
    expect(ms.status).toBe(201);

    const statuses = await request(`/api/projects/${projectId}/statuses`, {}, a.cookie);
    expect(statuses.status).toBe(200);
    expect((statuses.json.statuses as Json[]).map((s) => s.key)).toEqual([
      "backlog",
      "in_progress",
      "blocked",
      "waiting_for_approval",
      "review",
      "deploying_test",
      "qa",
      "deploying_prod",
      "done",
    ]);

    const kanban = await request(`/api/projects/${projectId}/kanban`, {}, a.cookie);
    expect(kanban.status).toBe(200);
    expect(kanban.json.columns).toBeTruthy();
    expect((kanban.json.statuses as Json[]).length).toBe(9);
    expect((kanban.json.columns as Record<string, Json[]>).backlog).toBeDefined();
    expect((kanban.json.columns as Record<string, Json[]>).review).toBeDefined();

    const timeline = await request(`/api/projects/${projectId}/timeline`, {}, a.cookie);
    expect(timeline.status).toBe(200);
    expect(Array.isArray(timeline.json.items)).toBe(true);
    expect((timeline.json.items as Json[]).length).toBeGreaterThan(0);
  });

  it("auto-fills UTC dates so tasks appear on the timeline without manual range", async () => {
    const a = await register("Tline", { admin: true });
    const clientId = await createClient(a.cookie, "TlineCo");
    const created = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "Tline", client_id: clientId }) },
      a.cookie,
    );
    const projectId = (created.json.project as Json).id as string;
    const today = new Date().toISOString().slice(0, 10);

    const t = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "No dates", type: "task" }) },
      a.cookie,
    );
    expect(t.status).toBe(201);
    const ticket = t.json.ticket as Json;
    expect(ticket.date_from).toBe(today);
    expect(ticket.date_to).toBe(today);

    const viaNull = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Null dates from SPA",
          type: "task",
          date_from: null,
          date_to: null,
        }),
      },
      a.cookie,
    );
    expect((viaNull.json.ticket as Json).date_from).toBe(today);
    expect((viaNull.json.ticket as Json).date_to).toBe(today);

    const ticketId = ticket.id as string;

    const timeline = await request(`/api/projects/${projectId}/timeline`, {}, a.cookie);
    expect((timeline.json.items as Json[]).some((i) => i.id === ticketId)).toBe(true);

    const keptFrom = "2026-01-01";
    const keptTo = "2026-01-15";
    const manual = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Manual range",
          type: "task",
          date_from: keptFrom,
          date_to: keptTo,
        }),
      },
      a.cookie,
    );
    expect((manual.json.ticket as Json).date_from).toBe(keptFrom);
    expect((manual.json.ticket as Json).date_to).toBe(keptTo);
    const manualId = (manual.json.ticket as Json).id as string;

    const patched = await request(
      `/api/tickets/${manualId}`,
      { method: "PATCH", body: JSON.stringify({ status: "done" }) },
      a.cookie,
    );
    expect(patched.status).toBe(200);
    expect((patched.json.ticket as Json).date_from).toBe(keptFrom);
    expect((patched.json.ticket as Json).date_to).toBe(keptTo);

    const toDone = await request(
      `/api/tickets/${ticketId}`,
      { method: "PATCH", body: JSON.stringify({ status: "in_progress" }) },
      a.cookie,
    );
    expect(toDone.status).toBe(200);
    expect((toDone.json.ticket as Json).date_from).toBe(today);
    const finished = await request(
      `/api/tickets/${ticketId}`,
      { method: "PATCH", body: JSON.stringify({ status: "done" }) },
      a.cookie,
    );
    expect((finished.json.ticket as Json).date_to).toBe(today);
  });
});

describe("M6 collaboration", () => {
  it("manages client and project members", async () => {
    const owner = await register("Owner", { admin: true });
    const invitee = await register("Invitee");
    const stranger = await register("Stranger");
    const clientId = await createClient(owner.cookie, "MemberCo");

    const listEmpty = await request(`/api/clients/${clientId}/members`, {}, owner.cookie);
    expect(listEmpty.status).toBe(200);
    expect((listEmpty.json.members as Json[]).length).toBe(1);

    const memberDenied = await request(
      `/api/clients/${clientId}/members`,
      {
        method: "POST",
        body: JSON.stringify({ user_id: invitee.userId, role: "member" }),
      },
      invitee.cookie,
    );
    expect(memberDenied.status).toBe(403);

    const added = await request(
      `/api/clients/${clientId}/members`,
      {
        method: "POST",
        body: JSON.stringify({ user_id: invitee.userId, role: "member" }),
      },
      owner.cookie,
    );
    expect(added.status).toBe(201);
    expect((added.json.member as Json).user_id).toBe(invitee.userId);

    const listed = await request(`/api/clients/${clientId}/members`, {}, invitee.cookie);
    expect(listed.status).toBe(200);
    expect((listed.json.members as Json[]).length).toBe(2);

    const proj = await request(
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({ name: "TeamProj", client_id: clientId }),
      },
      owner.cookie,
    );
    const projectId = (proj.json.project as Json).id as string;

    const projAddStranger = await request(
      `/api/projects/${projectId}/members`,
      {
        method: "POST",
        body: JSON.stringify({ user_id: stranger.userId, role: "member" }),
      },
      owner.cookie,
    );
    expect(projAddStranger.status).toBe(400);

    const projAdd = await request(
      `/api/projects/${projectId}/members`,
      {
        method: "POST",
        body: JSON.stringify({ user_id: invitee.userId, role: "member" }),
      },
      owner.cookie,
    );
    expect(projAdd.status).toBe(201);

    const projMembers = await request(`/api/projects/${projectId}/members`, {}, invitee.cookie);
    expect(projMembers.status).toBe(200);
    expect((projMembers.json.members as Json[]).length).toBe(2);
    for (const m of projMembers.json.members as Json[]) {
      expect(m).toHaveProperty("lane");
    }

    const laneDenied = await request(
      `/api/clients/${clientId}/members/${invitee.userId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ lane: "developer" }),
      },
      invitee.cookie,
    );
    expect(laneDenied.status).toBe(403);

    const laneBad = await request(
      `/api/clients/${clientId}/members/${invitee.userId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ lane: "hacker" }),
      },
      owner.cookie,
    );
    expect(laneBad.status).toBe(400);

    const laneSet = await request(
      `/api/clients/${clientId}/members/${invitee.userId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ lane: "developer" }),
      },
      owner.cookie,
    );
    expect(laneSet.status).toBe(200);
    expect((laneSet.json.member as Json).lane).toBe("developer");

    const laneMm = await request(
      `/api/clients/${clientId}/members/${invitee.userId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ lane: "mm" }),
      },
      owner.cookie,
    );
    expect(laneMm.status).toBe(200);
    expect((laneMm.json.member as Json).lane).toBe("mm");

    const laneClear = await request(
      `/api/clients/${clientId}/members/${invitee.userId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ lane: null }),
      },
      owner.cookie,
    );
    expect(laneClear.status).toBe(200);
    expect((laneClear.json.member as Json).lane).toBeNull();

    // Project members GET joins Space lane
    const spaceLane = await request(
      `/api/clients/${clientId}/members/${invitee.userId}`,
      { method: "PATCH", body: JSON.stringify({ lane: "pm", agent_type: "sessions" }) },
      owner.cookie,
    );
    expect(spaceLane.status).toBe(200);
    const projJoined = await request(`/api/projects/${projectId}/members`, {}, owner.cookie);
    const inviteeRow = (projJoined.json.members as Json[]).find(
      (m) => m.user_id === invitee.userId,
    );
    expect(inviteeRow?.lane).toBe("pm");
    expect(inviteeRow?.agent_type).toBe("sessions");

    const removeLastOwner = await request(
      `/api/clients/${clientId}/members/${owner.userId}`,
      { method: "DELETE" },
      owner.cookie,
    );
    expect(removeLastOwner.status).toBe(400);

    const removed = await request(
      `/api/projects/${projectId}/members/${invitee.userId}`,
      { method: "DELETE" },
      owner.cookie,
    );
    expect(removed.status).toBe(200);

    const afterRemove = await request(`/api/projects/${projectId}`, {}, invitee.cookie);
    expect(afterRemove.status).toBe(403);
  });

  it("supports assignee, due_at, priority and delete guard", async () => {
    const owner = await register("Owner2", { admin: true });
    const member = await register("Member2");
    const clientId = await createClient(owner.cookie, "CollabCo");

    await request(
      `/api/clients/${clientId}/members`,
      {
        method: "POST",
        body: JSON.stringify({ user_id: member.userId, role: "member" }),
      },
      owner.cookie,
    );

    const proj = await request(
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({ name: "Collab", client_id: clientId }),
      },
      owner.cookie,
    );
    const projectId = (proj.json.project as Json).id as string;

    await request(
      `/api/projects/${projectId}/members`,
      {
        method: "POST",
        body: JSON.stringify({ user_id: member.userId, role: "member" }),
      },
      owner.cookie,
    );

    const created = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Assigned",
          type: "task",
          priority: "high",
          assignee_id: member.userId,
          due_at: "2026-10-01",
        }),
      },
      owner.cookie,
    );
    expect(created.status).toBe(201);
    const ticket = created.json.ticket as Json;
    expect(ticket.priority).toBe("high");
    expect(ticket.assignee_id).toBe(member.userId);
    expect(ticket.due_at).toBe("2026-10-01");
    expect(ticket.created_by).toBe(owner.userId);
    const ticketId = ticket.id as string;

    const asOwnerCreator = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Sync stub",
          type: "task",
          status: "backlog",
          assignee_id: member.userId,
          created_by_owner: true,
        }),
      },
      member.cookie,
    );
    expect(asOwnerCreator.status).toBe(201);
    const syncTicket = asOwnerCreator.json.ticket as Json;
    expect(syncTicket.created_by).toBe(owner.userId);
    expect(syncTicket.assignee_id).toBe(member.userId);

    const patched = await request(
      `/api/tickets/${ticketId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ priority: "urgent", due_at: "2026-10-15", assignee_id: null }),
      },
      member.cookie,
    );
    expect(patched.status).toBe(200);
    expect((patched.json.ticket as Json).priority).toBe("urgent");
    expect((patched.json.ticket as Json).assignee_id).toBeNull();
    expect((patched.json.ticket as Json).due_at).toBe("2026-10-15");

    await request(
      `/api/tickets/${ticketId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ assignee_id: member.userId }),
      },
      member.cookie,
    );
    const mine = await request(
      `/api/projects/${projectId}/tickets?assignee_id=me`,
      {},
      member.cookie,
    );
    expect(mine.status).toBe(200);
    expect((mine.json.tickets as Json[]).some((t) => t.id === ticketId)).toBe(true);

    const createdByMember = await request(
      `/api/projects/${projectId}/tickets?created_by=me`,
      {},
      member.cookie,
    );
    expect(createdByMember.status).toBe(200);
    expect(
      (createdByMember.json.tickets as Json[]).some((t) => t.id === ticketId),
    ).toBe(false);

    const memberTicket = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "Mine", type: "task" }) },
      member.cookie,
    );
    const memberTicketId = (memberTicket.json.ticket as Json).id as string;

    const createdByMe = await request(
      `/api/projects/${projectId}/tickets?created_by=me`,
      {},
      member.cookie,
    );
    expect(createdByMe.status).toBe(200);
    expect(
      (createdByMe.json.tickets as Json[]).some((t) => t.id === memberTicketId),
    ).toBe(true);

    const memberDeleteOwn = await request(
      `/api/tickets/${memberTicketId}`,
      { method: "DELETE" },
      member.cookie,
    );
    expect(memberDeleteOwn.status).toBe(200);

    const ownerTicket = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "Owner's", type: "task" }) },
      owner.cookie,
    );
    const ownerTicketId = (ownerTicket.json.ticket as Json).id as string;

    const memberCannotDelete = await request(
      `/api/tickets/${ownerTicketId}`,
      { method: "DELETE" },
      member.cookie,
    );
    expect(memberCannotDelete.status).toBe(403);

    const ownerCanDelete = await request(
      `/api/tickets/${ownerTicketId}`,
      { method: "DELETE" },
      owner.cookie,
    );
    expect(ownerCanDelete.status).toBe(200);
  });
});

describe("M7 scale and durability", () => {
  it("paginates tickets and filters archived done on kanban", async () => {
    const { cookie } = await register("Pager", { admin: true });
    const clientId = await createClient(cookie, "PageCo");
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "Paged", client_id: clientId }) },
      cookie,
    );
    const projectId = (proj.json.project as Json).id as string;

    for (let i = 0; i < 5; i++) {
      const res = await request(
        `/api/projects/${projectId}/tickets`,
        {
          method: "POST",
          body: JSON.stringify({ title: `T${i}`, type: "task", status: "backlog" }),
        },
        cookie,
      );
      expect(res.status).toBe(201);
    }

    const page1 = await request(
      `/api/projects/${projectId}/tickets?limit=2`,
      {},
      cookie,
    );
    expect(page1.status).toBe(200);
    expect((page1.json.tickets as Json[]).length).toBe(2);
    expect(typeof page1.json.next_cursor).toBe("string");

    const page2 = await request(
      `/api/projects/${projectId}/tickets?limit=2&cursor=${encodeURIComponent(page1.json.next_cursor as string)}`,
      {},
      cookie,
    );
    expect(page2.status).toBe(200);
    expect((page2.json.tickets as Json[]).length).toBe(2);
    const ids1 = (page1.json.tickets as Json[]).map((t) => t.id);
    const ids2 = (page2.json.tickets as Json[]).map((t) => t.id);
    expect(ids1.some((id) => ids2.includes(id))).toBe(false);

    const mkDone = async (title: string, daysAgo: number) => {
      const res = await request(
        `/api/projects/${projectId}/tickets`,
        {
          method: "POST",
          body: JSON.stringify({ title, type: "task", status: "done" }),
        },
        cookie,
      );
      expect(res.status).toBe(201);
      const id = (res.json.ticket as Json).id as string;
      const at = new Date(Date.now() - daysAgo * 86400_000).toISOString();
      await env.DB.prepare(`UPDATE tickets SET updated_at = ? WHERE id = ?`).bind(at, id).run();
      return id;
    };

    const withinWindowId = await mkDone("Done6d", 6);
    const archivedId = await mkDone("Done8d", 8);
    const recentDone = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({ title: "RecentDone", type: "task", status: "done" }),
      },
      cookie,
    );
    expect(recentDone.status).toBe(201);

    const kanban = await request(`/api/projects/${projectId}/kanban`, {}, cookie);
    expect(kanban.status).toBe(200);
    const doneCol = (kanban.json.columns as Record<string, Json[]>).done;
    expect(doneCol.some((t) => t.id === withinWindowId)).toBe(true);
    expect(doneCol.some((t) => t.id === archivedId)).toBe(false);
    expect(doneCol.some((t) => t.title === "RecentDone")).toBe(true);

    const archived = await request(
      `/api/projects/${projectId}/kanban?include_archived=true`,
      {},
      cookie,
    );
    expect(
      ((archived.json.columns as Record<string, Json[]>).done).some((t) => t.id === archivedId),
    ).toBe(true);

    const listDefault = await request(`/api/projects/${projectId}/tickets?type=task`, {}, cookie);
    expect(listDefault.status).toBe(200);
    const listIds = (listDefault.json.tickets as Json[]).map((t) => t.id);
    expect(listIds).toContain(withinWindowId);
    expect(listIds).not.toContain(archivedId);

    const listArchived = await request(
      `/api/projects/${projectId}/tickets?type=task&include_archived=true`,
      {},
      cookie,
    );
    expect((listArchived.json.tickets as Json[]).map((t) => t.id)).toContain(archivedId);
  });

  it("exclude_done hides all category=done tickets from list (incl. recent)", async () => {
    const { cookie, userId } = await register("ExcludeDone", { admin: true });
    const clientId = await createClient(cookie, "ExcludeDoneCo");
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "ExcludeDone", client_id: clientId }) },
      cookie,
    );
    const projectId = (proj.json.project as Json).id as string;

    const active = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "StillOpen",
          type: "task",
          status: "in_progress",
          assignee_id: userId,
        }),
      },
      cookie,
    );
    expect(active.status).toBe(201);
    const activeId = (active.json.ticket as Json).id as string;

    const recentDone = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "JustFinished",
          type: "task",
          status: "done",
          assignee_id: userId,
        }),
      },
      cookie,
    );
    expect(recentDone.status).toBe(201);
    const doneId = (recentDone.json.ticket as Json).id as string;

    const defaultList = await request(
      `/api/projects/${projectId}/tickets?assignee_id=me`,
      {},
      cookie,
    );
    expect(defaultList.status).toBe(200);
    const defaultIds = (defaultList.json.tickets as Json[]).map((t) => t.id);
    expect(defaultIds).toContain(activeId);
    expect(defaultIds).toContain(doneId);

    const excluded = await request(
      `/api/projects/${projectId}/tickets?assignee_id=me&exclude_done=true`,
      {},
      cookie,
    );
    expect(excluded.status).toBe(200);
    const excludedIds = (excluded.json.tickets as Json[]).map((t) => t.id);
    expect(excludedIds).toContain(activeId);
    expect(excludedIds).not.toContain(doneId);

    const statusesGet = await request(`/api/projects/${projectId}/statuses`, {}, cookie);
    expect(statusesGet.status).toBe(200);
    const existing = statusesGet.json.statuses as Json[];
    const putStatuses = await request(
      `/api/projects/${projectId}/statuses`,
      {
        method: "PUT",
        body: JSON.stringify({
          statuses: [
            ...existing.map((s, i) => ({
              key: s.key as string,
              label: s.label as string,
              category: s.category as string,
              sort_order: (s.sort_order as number) ?? i,
            })),
            { key: "shipped", label: "Shipped", category: "done", sort_order: 99 },
          ],
        }),
      },
      cookie,
    );
    expect(putStatuses.status).toBe(200);
    const customDone = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "CustomDoneKey",
          type: "task",
          status: "shipped",
          assignee_id: userId,
        }),
      },
      cookie,
    );
    expect(customDone.status).toBe(201);
    const customDoneId = (customDone.json.ticket as Json).id as string;
    const excludedCustom = await request(
      `/api/projects/${projectId}/tickets?assignee_id=me&exclude_done=true`,
      {},
      cookie,
    );
    expect((excludedCustom.json.tickets as Json[]).map((t) => t.id)).not.toContain(customDoneId);
  });

  it("puts status-changed tickets at column top via MAX(sort_order)+1", async () => {
    const { cookie } = await register("StatusTop", { admin: true });
    const clientId = await createClient(cookie, "StatusTopCo");
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "StatusTop", client_id: clientId }) },
      cookie,
    );
    const projectId = (proj.json.project as Json).id as string;

    const oldDone = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({ title: "OldDone", type: "task", status: "done" }),
      },
      cookie,
    );
    expect(oldDone.status).toBe(201);
    const oldDoneId = (oldDone.json.ticket as Json).id as string;
    await env.DB.prepare(`UPDATE tickets SET sort_order = 50 WHERE id = ?`)
      .bind(oldDoneId)
      .run();

    const mover = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({ title: "Mover", type: "task", status: "backlog" }),
      },
      cookie,
    );
    expect(mover.status).toBe(201);
    const moverId = (mover.json.ticket as Json).id as string;

    // Client sends a low sort_order (legacy length-based); server must still top the column.
    const patched = await request(
      `/api/tickets/${moverId}`,
      { method: "PATCH", body: JSON.stringify({ status: "done", sort_order: 0 }) },
      cookie,
    );
    expect(patched.status).toBe(200);
    expect((patched.json.ticket as Json).status).toBe("done");
    expect((patched.json.ticket as Json).sort_order).toBe(51);

    const sameStatus = await request(
      `/api/tickets/${moverId}`,
      { method: "PATCH", body: JSON.stringify({ sort_order: 10 }) },
      cookie,
    );
    expect(sameStatus.status).toBe(200);
    expect((sameStatus.json.ticket as Json).sort_order).toBe(10);

    const kanban = await request(`/api/projects/${projectId}/kanban`, {}, cookie);
    expect(kanban.status).toBe(200);
    // After DnD-style same-status reorder to 10, oldDone (50) stays above mover (10).
    const done = (kanban.json.columns as Record<string, Json[]>).done;
    expect(done.map((t) => t.title)).toEqual(["OldDone", "Mover"]);
  });

  it("lists tickets, kanban columns, and timeline rows newest-first", async () => {
    const { cookie } = await register("NewestFirst", { admin: true });
    const clientId = await createClient(cookie, "NewestCo");
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "Newest", client_id: clientId }) },
      cookie,
    );
    const projectId = (proj.json.project as Json).id as string;
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await request(
        `/api/projects/${projectId}/tickets`,
        {
          method: "POST",
          body: JSON.stringify({ title: `N${i}`, type: "task", status: "backlog" }),
        },
        cookie,
      );
      expect(res.status).toBe(201);
      const id = (res.json.ticket as Json).id as string;
      ids.push(id);
      const created = `2026-02-0${i + 1}T00:00:00.000Z`;
      const from = `2026-03-0${i + 1}`;
      await env.DB.prepare(
        `UPDATE tickets SET created_at = ?, date_from = ?, date_to = ? WHERE id = ?`,
      )
        .bind(created, from, from, id)
        .run();
    }

    const page1 = await request(
      `/api/projects/${projectId}/tickets?limit=2`,
      {},
      cookie,
    );
    expect(page1.status).toBe(200);
    expect((page1.json.tickets as Json[]).map((t) => t.title)).toEqual(["N2", "N1"]);
    expect(typeof page1.json.next_cursor).toBe("string");

    const page2 = await request(
      `/api/projects/${projectId}/tickets?limit=2&cursor=${encodeURIComponent(page1.json.next_cursor as string)}`,
      {},
      cookie,
    );
    expect(page2.status).toBe(200);
    expect((page2.json.tickets as Json[]).map((t) => t.title)).toEqual(["N0"]);
    expect(page2.json.next_cursor).toBeNull();

    const kanban = await request(`/api/projects/${projectId}/kanban`, {}, cookie);
    expect(kanban.status).toBe(200);
    const backlog = (kanban.json.columns as Record<string, Json[]>).backlog;
    expect(backlog.map((t) => t.title)).toEqual(["N2", "N1", "N0"]);

    const timeline = await request(`/api/projects/${projectId}/timeline`, {}, cookie);
    expect(timeline.status).toBe(200);
    expect((timeline.json.items as Json[]).map((t) => t.title)).toEqual(["N2", "N1", "N0"]);
  });

  it("lists projects newest-first with id tiebreak", async () => {
    const { cookie } = await register("ProjNewest", { admin: true });
    const clientId = await createClient(cookie, "ProjNewestCo");
    const names = ["P0", "P1", "P2"];
    const ids: string[] = [];
    for (const name of names) {
      const res = await request(
        "/api/projects",
        { method: "POST", body: JSON.stringify({ name, client_id: clientId }) },
        cookie,
      );
      expect(res.status).toBe(201);
      ids.push((res.json.project as Json).id as string);
    }
    const same = "2026-04-01T00:00:00.000Z";
    await env.DB.prepare(`UPDATE projects SET created_at = ? WHERE id IN (?, ?, ?)`)
      .bind(same, ids[0], ids[1], ids[2])
      .run();
    const listed = await request("/api/projects", {}, cookie);
    expect(listed.status).toBe(200);
    const ordered = [...ids].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
    expect((listed.json.projects as Json[]).map((p) => p.id)).toEqual(ordered);

    const hub = await request(`/api/clients/${clientId}/projects`, {}, cookie);
    expect((hub.json.projects as Json[]).map((p) => p.id)).toEqual(ordered);
  });

  it("supports direct upload url + confirm and session cleanup", async () => {
    const { cookie, userId } = await register("Uploader", { admin: true });
    const clientId = await createClient(cookie, "UpCo");
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "Up", client_id: clientId }) },
      cookie,
    );
    const projectId = (proj.json.project as Json).id as string;
    const ticket = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "Big", type: "task" }) },
      cookie,
    );
    const ticketId = (ticket.json.ticket as Json).id as string;

    const urlRes = await request(
      `/api/tickets/${ticketId}/files/upload-url`,
      {
        method: "POST",
        body: JSON.stringify({
          filename: "big.bin",
          mime: "application/octet-stream",
          size: 11,
        }),
      },
      cookie,
    );
    expect(urlRes.status).toBe(201);
    const uploadUrl = urlRes.json.upload_url as string;
    const r2Key = urlRes.json.r2_key as string;
    expect(uploadUrl).toBeTruthy();
    expect(r2Key).toBeTruthy();

    const put = await request(uploadUrl as string, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: "hello-world",
    });
    expect(put.status).toBe(204);

    const confirm = await request(
      `/api/tickets/${ticketId}/files/confirm`,
      {
        method: "POST",
        body: JSON.stringify({ r2_key: r2Key, filename: "big.bin", mime: "application/octet-stream", size: 11 }),
      },
      cookie,
    );
    expect(confirm.status).toBe(201);
    expect((confirm.json.file as Json).filename).toBe("big.bin");

    const expiredId = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
    )
      .bind(expiredId, userId, "2020-01-01T00:00:00.000Z", "2020-01-01T00:00:00.000Z")
      .run();

    const worker = await import("../src/index");
    await worker.default.scheduled(
      { scheduledTime: Date.now(), cron: "0 * * * *", noRetry() {} },
      env,
      { waitUntil() {}, passThroughOnException() {} },
    );

    const gone = await env.DB.prepare(`SELECT id FROM sessions WHERE id = ?`)
      .bind(expiredId)
      .first();
    expect(gone).toBeNull();
  });
});

describe("M8 concurrency and history", () => {
  it("returns 409 on version conflict and records activities", async () => {
    const { cookie } = await register("Concurrency", { admin: true });
    const clientId = await createClient(cookie, "OccCo");
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "Occ", client_id: clientId }) },
      cookie,
    );
    const projectId = (proj.json.project as Json).id as string;
    const created = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "V1", type: "task", status: "backlog" }) },
      cookie,
    );
    const ticketId = (created.json.ticket as Json).id as string;
    expect((created.json.ticket as Json).version).toBe(1);

    const ok = await request(
      `/api/tickets/${ticketId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: "in_progress", version: 1 }),
      },
      cookie,
    );
    expect(ok.status).toBe(200);
    expect((ok.json.ticket as Json).version).toBe(2);
    expect((ok.json.ticket as Json).status).toBe("in_progress");

    const conflict = await request(
      `/api/tickets/${ticketId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: "done", version: 1 }),
      },
      cookie,
    );
    expect(conflict.status).toBe(409);

    const activities = await request(`/api/tickets/${ticketId}/activities`, {}, cookie);
    expect(activities.status).toBe(200);
    const rows = activities.json.activities as Json[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((a) => a.field === "status" && a.new_val === "in_progress")).toBe(true);
  });
});

describe("account profile and password", () => {
  it("searches users by name or email for typeahead", async () => {
    const a = await register("AliceSearch");
    const b = await register("BobSearch");
    const short = await request("/api/users/search?q=a", {}, a.cookie);
    expect(short.status).toBe(400);

    const byName = await request("/api/users/search?q=BobS", {}, a.cookie);
    expect(byName.status).toBe(200);
    const nameHits = byName.json.users as Json[];
    expect(nameHits.some((u) => u.id === b.userId)).toBe(true);
    expect(nameHits.every((u) => "email" in u && "name" in u && "id" in u)).toBe(true);
    expect(nameHits.every((u) => !("is_admin" in u))).toBe(true);

    const emailPrefix = b.email.slice(0, 8);
    const byEmail = await request(
      `/api/users/search?q=${encodeURIComponent(emailPrefix)}`,
      {},
      a.cookie,
    );
    expect(byEmail.status).toBe(200);
    expect((byEmail.json.users as Json[]).some((u) => u.id === b.userId)).toBe(true);

    const anon = await request("/api/users/search?q=Bob");
    expect(anon.status).toBe(401);
  });

  it("patches name/email and changes password", async () => {
    const { cookie, email } = await register("Pat");
    const patch = await request(
      "/api/users/me",
      { method: "PATCH", body: JSON.stringify({ name: "Patricia", email: `patricia_${crypto.randomUUID()}@example.com` }) },
      cookie,
    );
    expect(patch.status).toBe(200);
    expect((patch.json.user as Json).name).toBe("Patricia");
    expect((patch.json.user as Json).email).not.toBe(email);

    const badPw = await request(
      "/api/auth/password",
      {
        method: "POST",
        body: JSON.stringify({ current_password: "wrong", new_password: "newpassword1" }),
      },
      cookie,
    );
    expect(badPw.status).toBe(401);

    const okPw = await request(
      "/api/auth/password",
      {
        method: "POST",
        body: JSON.stringify({ current_password: "password123", new_password: "newpassword1" }),
      },
      cookie,
    );
    expect(okPw.status).toBe(200);

    const loginOld = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: (patch.json.user as Json).email, password: "password123" }),
    });
    expect(loginOld.status).toBe(401);

    const loginNew = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: (patch.json.user as Json).email, password: "newpassword1" }),
    });
    expect(loginNew.status).toBe(200);
  });
});

describe("search", () => {
  it("finds members-scoped clients, projects, and tickets by q", async () => {
    const { cookie } = await register("Searcher", { admin: true });
    const other = await register("Outsider", { admin: true });
    const clientId = await createClient(cookie, "SearchSpace");
    const outsiderClient = await createClient(other.cookie, "HiddenSpace");
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "AlphaSearchProj", client_id: clientId }) },
      cookie,
    );
    const projectId = (proj.json.project as Json).id as string;
    await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "UniqueNeedle Ticket", type: "task" }) },
      cookie,
    );
    await request(
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({ name: "HiddenProj", client_id: outsiderClient }),
      },
      other.cookie,
    );

    const empty = await request("/api/search?q=", {}, cookie);
    expect(empty.status).toBe(400);

    const byTicket = await request("/api/search?q=UniqueNeedle", {}, cookie);
    expect(byTicket.status).toBe(200);
    const tickets = byTicket.json.tickets as Json[];
    expect(tickets.some((t) => t.title === "UniqueNeedle Ticket")).toBe(true);

    const bySpace = await request("/api/search?q=SearchSpace", {}, cookie);
    expect((bySpace.json.clients as Json[]).some((c) => c.name === "SearchSpace")).toBe(true);
    expect((bySpace.json.clients as Json[]).some((c) => c.name === "HiddenSpace")).toBe(false);

    const byProj = await request("/api/search?q=AlphaSearch", {}, cookie);
    expect((byProj.json.projects as Json[]).some((p) => p.name === "AlphaSearchProj")).toBe(true);
    expect((byProj.json.projects as Json[]).some((p) => p.name === "HiddenProj")).toBe(false);
  });
});

describe("file Content-Disposition MIME allowlist", () => {
  it("treats safe image/pdf/plain as inline", () => {
    for (const mime of [
      "image/png",
      "image/jpeg",
      "image/gif",
      "image/webp",
      "application/pdf",
      "text/plain",
      "text/plain; charset=utf-8",
      "IMAGE/PNG",
    ]) {
      expect(isInlineViewableMime(mime)).toBe(true);
      expect(contentDispositionForMime(mime, "x.bin")).toMatch(/^inline;/);
    }
  });

  it("keeps HTML/SVG and unknown types as attachment (XSS)", () => {
    for (const mime of [
      "text/html",
      "image/svg+xml",
      "application/octet-stream",
      "application/zip",
      "text/javascript",
    ]) {
      expect(isInlineViewableMime(mime)).toBe(false);
      expect(contentDispositionForMime(mime, "x.bin")).toMatch(/^attachment;/);
    }
  });

  it("strips mime parameters and sanitizes filename quotes", () => {
    expect(baseMime("text/plain; charset=utf-8")).toBe("text/plain");
    expect(contentDispositionForMime("text/plain", 'a"b\nc')).toBe(
      'inline; filename="a_b_c"',
    );
  });
});

describe("comments and files", () => {
  it("adds comment and uploads file via R2", async () => {
    const { cookie } = await register("Cara", { admin: true });
    const clientId = await createClient(cookie, "FilesCo");
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "Files", client_id: clientId }) },
      cookie,
    );
    const projectId = (proj.json.project as Json).id as string;
    const ticket = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "With file", type: "task" }) },
      cookie,
    );
    const ticketId = (ticket.json.ticket as Json).id as string;

    const comment = await request(
      `/api/tickets/${ticketId}/comments`,
      { method: "POST", body: JSON.stringify({ body: "hello" }) },
      cookie,
    );
    expect(comment.status).toBe(201);

    const baseline = await request("/api/agent/events?limit=500", {}, cookie);
    const afterId = (baseline.json.events as Json[]).at(-1)?.id as string | undefined;
    const commentId = (comment.json.comment as Json).id as string;
    const patched = await request(
      `/api/comments/${commentId}`,
      { method: "PATCH", body: JSON.stringify({ body: "<!-- pm-checkpoint-status --> hello2" }) },
      cookie,
    );
    expect(patched.status).toBe(200);
    expect((patched.json.comment as Json).body).toContain("hello2");

    const pullPath = afterId
      ? `/api/agent/events?after_id=${afterId}&limit=50`
      : "/api/agent/events?limit=50";
    const pull = await request(pullPath, {}, cookie);
    const commentEvents = ((pull.json.events as Json[]) ?? []).filter(
      (e) => e.event_type === "comment_added" && e.ticket_id === ticketId,
    );
    expect(commentEvents).toHaveLength(0);

    const listed = await request(`/api/tickets/${ticketId}/comments`, {}, cookie);
    expect((listed.json.comments as Json[])[0].updated_at).toBeTruthy();

    const form = new FormData();
    form.append("file", new File(["hello-bytes"], "note.txt", { type: "text/plain" }));
    const upload = await request(
      `/api/tickets/${ticketId}/files`,
      { method: "POST", body: form },
      cookie,
    );
    expect(upload.status).toBe(201);
    const fileId = (upload.json.file as Json).id as string;

    const dl = await request(`/api/files/${fileId}`, {}, cookie);
    expect(dl.status).toBe(200);
    expect(dl.json.raw).toBe("hello-bytes");
    expect(dl.headers.get("Content-Disposition")).toMatch(/^inline;/);
    expect(dl.headers.get("Content-Type")).toMatch(/^text\/plain/);
  });

  it("sets Content-Disposition inline for viewable MIME and attachment otherwise", async () => {
    const { cookie } = await register("FileDisp", { admin: true });
    const clientId = await createClient(cookie, "DispCo");
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "Disp", client_id: clientId }) },
      cookie,
    );
    const projectId = (proj.json.project as Json).id as string;
    const ticket = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "Disp file", type: "task" }) },
      cookie,
    );
    const ticketId = (ticket.json.ticket as Json).id as string;

    const pngForm = new FormData();
    pngForm.append(
      "file",
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "dot.png", { type: "image/png" }),
    );
    const pngUp = await request(
      `/api/tickets/${ticketId}/files`,
      { method: "POST", body: pngForm },
      cookie,
    );
    expect(pngUp.status).toBe(201);
    const pngId = (pngUp.json.file as Json).id as string;
    const pngDl = await request(`/api/files/${pngId}`, {}, cookie);
    expect(pngDl.status).toBe(200);
    expect(pngDl.headers.get("Content-Disposition")).toMatch(/^inline;/);
    expect(pngDl.headers.get("Content-Type")).toBe("image/png");

    const binForm = new FormData();
    binForm.append(
      "file",
      new File([new Uint8Array([1, 2, 3])], "blob.bin", { type: "application/octet-stream" }),
    );
    const binUp = await request(
      `/api/tickets/${ticketId}/files`,
      { method: "POST", body: binForm },
      cookie,
    );
    expect(binUp.status).toBe(201);
    const binId = (binUp.json.file as Json).id as string;
    const binDl = await request(`/api/files/${binId}`, {}, cookie);
    expect(binDl.status).toBe(200);
    expect(binDl.headers.get("Content-Disposition")).toMatch(/^attachment;/);
    expect(binDl.headers.get("Content-Type")).toBe("application/octet-stream");
  });
});

describe("comment @mentions", () => {
  it("extracts @Name handles case-insensitively and skips email mid-@", () => {
    expect(extractMentionHandles("hey @pm and @PM please")).toEqual(["pm"]);
    expect(extractMentionHandles("@Pm review")).toEqual(["pm"]);
    expect(extractMentionHandles("ping @qa,@ta")).toEqual(["qa", "ta"]);
    expect(extractMentionHandles("mail user@pm.com ok")).toEqual([]);
    expect(extractMentionHandles("no mentions here")).toEqual([]);
  });

  it("puts mention_user_ids on comment_added for project members", async () => {
    const owner = await register("MentionOwner", { admin: true });
    const pm = await register("pm");
    const outsider = await register("pm"); // same name, not a project member

    const clientId = await createClient(owner.cookie, "MentionCo");
    const clientAdd = await request(
      `/api/clients/${clientId}/members`,
      {
        method: "POST",
        body: JSON.stringify({ user_id: pm.userId, role: "member" }),
      },
      owner.cookie,
    );
    expect(clientAdd.status).toBe(201);

    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "MentionProj", client_id: clientId }) },
      owner.cookie,
    );
    const projectId = (proj.json.project as Json).id as string;

    const invite = await request(
      `/api/projects/${projectId}/members`,
      {
        method: "POST",
        body: JSON.stringify({ user_id: pm.userId, role: "member", lane: "pm" }),
      },
      owner.cookie,
    );
    expect(invite.status).toBe(201);

    const ticket = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "Need PM", type: "task" }) },
      owner.cookie,
    );
    const ticketId = (ticket.json.ticket as Json).id as string;

    const baseline = await request("/api/agent/events?limit=500", {}, owner.cookie);
    const afterId = (baseline.json.events as Json[]).at(-1)?.id as string | undefined;

    const comment = await request(
      `/api/tickets/${ticketId}/comments`,
      { method: "POST", body: JSON.stringify({ body: "Please look @PM thanks" }) },
      owner.cookie,
    );
    expect(comment.status).toBe(201);

    const pullPath = afterId
      ? `/api/agent/events?after_id=${afterId}&limit=50`
      : "/api/agent/events?limit=50";
    const pull = await request(pullPath, {}, owner.cookie);
    const events = (pull.json.events as Json[]).filter(
      (e) => e.ticket_id === ticketId && e.event_type === "comment_added",
    );
    expect(events).toHaveLength(1);
    expect((events[0]!.payload as Json).mention_user_ids).toEqual([pm.userId]);
    expect((events[0]!.payload as Json).mention_user_ids).not.toContain(outsider.userId);
  });
});

describe("A1 agent event log", () => {
  it("requires auth for pull and rejects unknown after_id", async () => {
    const anon = await request("/api/agent/events");
    expect(anon.status).toBe(401);

    const { cookie } = await register("GatewayBot");
    const bad = await request(
      "/api/agent/events?after_id=does-not-exist",
      {},
      cookie,
    );
    expect(bad.status).toBe(400);
    expect(bad.json.error).toBe("invalid_after_id");
  });

  it("appends on ticket/comment mutate and supports after_id tail", async () => {
    const { cookie, userId } = await register("AgentActor", { admin: true });
    const clientId = await createClient(cookie, "AgentCo");
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "AgentProj", client_id: clientId }) },
      cookie,
    );
    const projectId = (proj.json.project as Json).id as string;

    const baseline = await request("/api/agent/events?limit=500", {}, cookie);
    expect(baseline.status).toBe(200);
    const baselineEvents = baseline.json.events as Json[];
    const afterId = baselineEvents.at(-1)?.id as string | undefined;

    const created = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({ title: "Wake me", type: "task", assignee_id: userId }),
      },
      cookie,
    );
    expect(created.status).toBe(201);
    const ticketId = (created.json.ticket as Json).id as string;

    const patched = await request(
      `/api/tickets/${ticketId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: "in_progress", version: 1 }),
      },
      cookie,
    );
    expect(patched.status).toBe(200);

    const comment = await request(
      `/api/tickets/${ticketId}/comments`,
      { method: "POST", body: JSON.stringify({ body: "ping agent" }) },
      cookie,
    );
    expect(comment.status).toBe(201);
    const commentId = (comment.json.comment as Json).id as string;

    const deleted = await request(`/api/tickets/${ticketId}`, { method: "DELETE" }, cookie);
    expect(deleted.status).toBe(200);

    const pullPath = afterId
      ? `/api/agent/events?after_id=${afterId}&limit=50`
      : "/api/agent/events?limit=50";
    const pull = await request(pullPath, {}, cookie);
    expect(pull.status).toBe(200);
    const events = (pull.json.events as Json[]).filter((e) => e.ticket_id === ticketId);
    expect(events).toHaveLength(4);
    expect(events.map((e) => e.event_type)).toEqual([
      "ticket_created",
      "ticket_updated",
      "comment_added",
      "ticket_deleted",
    ]);

    expect(events[0].project_id).toBe(projectId);
    expect(events[0].actor_user_id).toBe(userId);
    expect(events[0].assignee_user_id).toBe(userId);

    const updatedPayload = events[1].payload as Json;
    expect(updatedPayload.changed_fields).toEqual(expect.arrayContaining(["status"]));
    expect(updatedPayload.status).toBe("in_progress");
    expect((events[2].payload as Json).comment_id).toBe(commentId);

    const mid = events[1].id as string;
    const page = await request(`/api/agent/events?after_id=${mid}&limit=50`, {}, cookie);
    expect(page.status).toBe(200);
    const pageTicketEvents = (page.json.events as Json[]).filter(
      (e) => e.ticket_id === ticketId,
    );
    expect(pageTicketEvents.map((e) => e.event_type)).toEqual([
      "comment_added",
      "ticket_deleted",
    ]);
  });

  it("does not append ticket_updated when PATCH changes nothing", async () => {
    const { cookie } = await register("NoopPatch", { admin: true });
    const clientId = await createClient(cookie, "NoopCo");
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "Noop", client_id: clientId }) },
      cookie,
    );
    const projectId = (proj.json.project as Json).id as string;
    const created = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "Stable", type: "task" }) },
      cookie,
    );
    const ticketId = (created.json.ticket as Json).id as string;
    const ticket = created.json.ticket as Json;

    const noop = await request(
      `/api/tickets/${ticketId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ title: ticket.title, version: ticket.version }),
      },
      cookie,
    );
    expect(noop.status).toBe(200);

    const after = await request("/api/agent/events?limit=500", {}, cookie);
    const forTicket = (after.json.events as Json[]).filter((e) => e.ticket_id === ticketId);
    expect(forTicket.map((e) => e.event_type)).toEqual(["ticket_created"]);
  });
});

describe("A14 space-sharded events / flow-gates", () => {
  it("stores client_id on append and filters events by client_ids", async () => {
    const { cookie } = await register("ShardActor", { admin: true });
    const spaceA = await createClient(cookie, "ShardA");
    const spaceB = await createClient(cookie, "ShardB");
    const projA = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "ProjA", client_id: spaceA }) },
      cookie,
    );
    const projB = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "ProjB", client_id: spaceB }) },
      cookie,
    );
    const projectA = (projA.json.project as Json).id as string;
    const projectB = (projB.json.project as Json).id as string;

    const baseline = await request("/api/agent/events?limit=500", {}, cookie);
    const afterId = (baseline.json.events as Json[]).at(-1)?.id as string | undefined;

    const tA = await request(
      `/api/projects/${projectA}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "A ticket", type: "task" }) },
      cookie,
    );
    const tB = await request(
      `/api/projects/${projectB}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "B ticket", type: "task" }) },
      cookie,
    );
    const ticketA = (tA.json.ticket as Json).id as string;
    const ticketB = (tB.json.ticket as Json).id as string;

    const pullPath = afterId
      ? `/api/agent/events?after_id=${afterId}&limit=50`
      : "/api/agent/events?limit=50";
    const all = await request(pullPath, {}, cookie);
    expect(all.status).toBe(200);
    const created = (all.json.events as Json[]).filter(
      (e) => e.event_type === "ticket_created" && (e.ticket_id === ticketA || e.ticket_id === ticketB),
    );
    expect(created).toHaveLength(2);
    expect(created.find((e) => e.ticket_id === ticketA)?.client_id).toBe(spaceA);
    expect(created.find((e) => e.ticket_id === ticketB)?.client_id).toBe(spaceB);

    const filteredA = await request(
      afterId
        ? `/api/agent/events?after_id=${afterId}&limit=50&client_ids=${spaceA}`
        : `/api/agent/events?limit=50&client_ids=${spaceA}`,
      {},
      cookie,
    );
    expect(filteredA.status).toBe(200);
    const onlyA = (filteredA.json.events as Json[]).filter(
      (e) => e.event_type === "ticket_created",
    );
    expect(onlyA.every((e) => e.client_id === spaceA)).toBe(true);
    expect(onlyA.some((e) => e.ticket_id === ticketA)).toBe(true);
    expect(onlyA.some((e) => e.ticket_id === ticketB)).toBe(false);

    const filteredBoth = await request(
      afterId
        ? `/api/agent/events?after_id=${afterId}&limit=50&client_ids=${spaceA},${spaceB}`
        : `/api/agent/events?limit=50&client_ids=${spaceA},${spaceB}`,
      {},
      cookie,
    );
    expect(filteredBoth.status).toBe(200);
    const both = (filteredBoth.json.events as Json[]).filter(
      (e) => e.ticket_id === ticketA || e.ticket_id === ticketB,
    );
    expect(both).toHaveLength(2);

    const bad = await request("/api/agent/events?client_ids=not-a-uuid", {}, cookie);
    expect(bad.status).toBe(400);
    expect(bad.json.error).toBe("invalid_client_ids");
  });

  it("scopes flow-gates EXISTS to client_ids", async () => {
    const owner = await register("ShardGate", { admin: true });
    const spaceQuiet = await createClient(owner.cookie, "QuietSpace");
    const spaceBusy = await createClient(owner.cookie, "BusySpace");
    const quietProj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "Quiet", client_id: spaceQuiet }) },
      owner.cookie,
    );
    const busyProj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "Busy", client_id: spaceBusy }) },
      owner.cookie,
    );
    const busyProjectId = (busyProj.json.project as Json).id as string;
    void quietProj;

    const created = await request(
      `/api/projects/${busyProjectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "Busy flow", type: "task" }) },
      owner.cookie,
    );
    const ticketId = (created.json.ticket as Json).id as string;
    await request(
      `/api/tickets/${ticketId}`,
      { method: "PATCH", body: JSON.stringify({ status: "in_progress" }) },
      owner.cookie,
    );

    const quietGates = await request(
      `/api/agent/flow-gates?client_ids=${spaceQuiet}`,
      {},
      owner.cookie,
    );
    expect(quietGates.status).toBe(200);
    expect(quietGates.json.in_progress).toBe(false);
    expect(quietGates.json.flow_active).toBe(false);

    const busyGates = await request(
      `/api/agent/flow-gates?client_ids=${spaceBusy}`,
      {},
      owner.cookie,
    );
    expect(busyGates.json.in_progress).toBe(true);
    expect(busyGates.json.flow_active).toBe(true);
  });
});

describe("platform admin", () => {
  it("forbids space create for non-admin and lists users for admin", async () => {
    const member = await register("Normie");
    const forbidden = await request(
      "/api/clients",
      { method: "POST", body: JSON.stringify({ name: "Nope" }) },
      member.cookie,
    );
    expect(forbidden.status).toBe(403);

    const deniedList = await request("/api/admin/users", {}, member.cookie);
    expect(deniedList.status).toBe(403);

    const admin = await register("Boss", { admin: true });
    const listed = await request("/api/admin/users", {}, admin.cookie);
    expect(listed.status).toBe(200);
    const users = listed.json.users as Json[];
    expect(users.some((u) => u.id === member.userId)).toBe(true);
    expect(users.some((u) => u.id === admin.userId && u.is_admin === true)).toBe(true);

    const created = await createClient(admin.cookie, "AdminSpace");
    expect(created).toBeTruthy();

    const invited = await request(
      `/api/clients/${created}/members`,
      {
        method: "POST",
        body: JSON.stringify({ email: member.email, role: "member" }),
      },
      admin.cookie,
    );
    expect(invited.status).toBe(201);
    expect((invited.json.member as Json).user_id).toBe(member.userId);
  });

  it("creates, patches, and soft-deletes agent accounts without email verify", async () => {
    const admin = await register("AgentAdmin", { admin: true });
    const space = await createClient(admin.cookie, `AgentProv_${crypto.randomUUID().slice(0, 8)}`);

    const rejectPw = await request(
      "/api/admin/users",
      {
        method: "POST",
        body: JSON.stringify({
          email: `bot-pw-${crypto.randomUUID().slice(0, 8)}@example.com`,
          name: "bot-pw",
          password: "password123",
          account_kind: "agent",
        }),
      },
      admin.cookie,
    );
    expect(rejectPw.status).toBe(400);
    expect(rejectPw.json.error).toBe("password_not_allowed");

    const created = await request(
      "/api/admin/users",
      {
        method: "POST",
        body: JSON.stringify({
          email: `bot-${crypto.randomUUID().slice(0, 8)}@example.com`,
          name: "bot-dev",
          account_kind: "agent",
        }),
      },
      admin.cookie,
    );
    expect(created.status).toBe(201);
    const bot = created.json.user as Json;
    expect(bot.account_kind).toBe("agent");
    expect(bot.is_admin).toBe(false);
    const botId = bot.id as string;
    const botEmail = bot.email as string;

    const login = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: botEmail, password: "password123" }),
    });
    expect(login.status).toBe(200);

    await request(
      `/api/clients/${space}/members`,
      {
        method: "POST",
        body: JSON.stringify({
          user_id: botId,
          role: "member",
          lane: "developer",
          agent_type: "sessions",
        }),
      },
      admin.cookie,
    );

    const patched = await request(
      `/api/admin/users/${botId}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          name: "bot-renamed",
        }),
      },
      admin.cookie,
    );
    expect(patched.status).toBe(200);
    expect((patched.json.user as Json).name).toBe("bot-renamed");

    const rejectPatchPw = await request(
      `/api/admin/users/${botId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ password: "password456" }),
      },
      admin.cookie,
    );
    expect(rejectPatchPw.status).toBe(400);
    expect(rejectPatchPw.json.error).toBe("password_not_allowed");

    const rotated = await request(
      "/api/admin/agent-bot-password",
      {
        method: "POST",
        body: JSON.stringify({ new_password: "password456" }),
      },
      admin.cookie,
    );
    expect(rotated.status).toBe(200);
    expect(rotated.json.password).toBe("password456");
    expect(rotated.json.updated).toBeGreaterThanOrEqual(1);

    const login2 = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: botEmail, password: "password456" }),
    });
    expect(login2.status).toBe(200);

    const human = await register("HumanNoDelete");
    const denyHuman = await request(
      `/api/admin/users/${human.userId}`,
      { method: "DELETE" },
      admin.cookie,
    );
    expect(denyHuman.status).toBe(400);
    expect(denyHuman.json.error).toBe("not_agent");

    const del = await request(
      `/api/admin/users/${botId}`,
      { method: "DELETE" },
      admin.cookie,
    );
    expect(del.status).toBe(200);
    expect(del.json.ok).toBe(true);

    const members = await request(`/api/clients/${space}/members`, {}, admin.cookie);
    expect(members.status).toBe(200);
    const list = members.json.members as Json[];
    expect(list.some((m) => m.user_id === botId)).toBe(false);

    const loginGone = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: botEmail, password: "password456" }),
    });
    expect(loginGone.status).toBe(401);

    const listed = await request("/api/admin/users", {}, admin.cookie);
    expect((listed.json.users as Json[]).some((u) => u.id === botId)).toBe(false);

    // Restore shared password for later tests (isolatedStorage: false).
    const restore = await request(
      "/api/admin/agent-bot-password",
      {
        method: "POST",
        body: JSON.stringify({ new_password: "password123" }),
      },
      admin.cookie,
    );
    expect(restore.status).toBe(200);
  });

  it("converts account_kind human↔agent and backfills sessions members as agent", async () => {
    const admin = await register("KindAdmin", { admin: true });
    const bot = await register("SessionsBot");
    const space = await createClient(admin.cookie, `KindSpace_${crypto.randomUUID().slice(0, 8)}`);

    const before = await request("/api/admin/users", {}, admin.cookie);
    const beforeBot = (before.json.users as Json[]).find((u) => u.id === bot.userId);
    expect(beforeBot?.account_kind).toBe("human");

    await request(
      `/api/clients/${space}/members`,
      {
        method: "POST",
        body: JSON.stringify({
          user_id: bot.userId,
          role: "member",
          lane: "pm",
          agent_type: "sessions",
        }),
      },
      admin.cookie,
    );

    // Simulate migration 0017 against this DB (vitest already applied SQL; re-run intent).
    await env.DB.prepare(
      `UPDATE users SET account_kind = 'agent'
       WHERE deleted_at IS NULL AND account_kind = 'human'
         AND id IN (SELECT DISTINCT user_id FROM client_members WHERE agent_type = 'sessions')`,
    ).run();

    const afterMig = await request("/api/admin/users", {}, admin.cookie);
    expect(
      (afterMig.json.users as Json[]).find((u) => u.id === bot.userId)?.account_kind,
    ).toBe("agent");

    const toHuman = await request(
      `/api/admin/users/${bot.userId}`,
      { method: "PATCH", body: JSON.stringify({ account_kind: "human" }) },
      admin.cookie,
    );
    expect(toHuman.status).toBe(200);
    expect((toHuman.json.user as Json).account_kind).toBe("human");

    const toAgent = await request(
      `/api/admin/users/${bot.userId}`,
      { method: "PATCH", body: JSON.stringify({ account_kind: "agent" }) },
      admin.cookie,
    );
    expect(toAgent.status).toBe(200);
    expect((toAgent.json.user as Json).account_kind).toBe("agent");
  });

  it("seeds admin from ADMIN_EMAIL when none exist and refuses demoting the last admin", async () => {
    const { ensureSeedAdmin } = await import("../src/lib/seed-admin");
    await env.DB.prepare(`UPDATE users SET is_admin = 0`).run();
    await ensureSeedAdmin({
      ...env,
      ADMIN_EMAIL: "seed-admin@example.com",
      ADMIN_PASSWORD: "password123",
      ADMIN_NAME: "Seed Admin",
    });

    const login = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "seed-admin@example.com", password: "password123" }),
    });
    expect(login.status).toBe(200);
    expect((login.json.user as Json).is_admin).toBe(true);
    const seedId = (login.json.user as Json).id as string;
    const cookie = cookieFrom(login.headers);

    const demote = await request(
      `/api/admin/users/${seedId}`,
      { method: "PATCH", body: JSON.stringify({ is_admin: false }) },
      cookie,
    );
    expect(demote.status).toBe(400);
    expect(demote.json.error).toBe("last_admin");
  });
});

describe("M10 project statuses", () => {
  it("allows owner to customize columns with migrate", async () => {
    const owner = await register("StatusOwner", { admin: true });
    const member = await register("StatusMember");
    const clientId = await createClient(owner.cookie, "StatusCo");
    await request(
      `/api/clients/${clientId}/members`,
      {
        method: "POST",
        body: JSON.stringify({ user_id: member.userId, role: "member" }),
      },
      owner.cookie,
    );
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "Board", client_id: clientId }) },
      owner.cookie,
    );
    const projectId = (proj.json.project as Json).id as string;
    await request(
      `/api/projects/${projectId}/members`,
      {
        method: "POST",
        body: JSON.stringify({ user_id: member.userId, role: "member" }),
      },
      owner.cookie,
    );

    const ticket = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({ title: "In review lane", type: "task", status: "review" }),
      },
      owner.cookie,
    );
    expect(ticket.status).toBe(201);

    const memberPut = await request(
      `/api/projects/${projectId}/statuses`,
      {
        method: "PUT",
        body: JSON.stringify({
          statuses: [
            { key: "backlog", label: "Backlog", category: "backlog" },
            { key: "done", label: "Done", category: "done" },
          ],
        }),
      },
      member.cookie,
    );
    expect(memberPut.status).toBe(403);

    const missingMigrate = await request(
      `/api/projects/${projectId}/statuses`,
      {
        method: "PUT",
        body: JSON.stringify({
          statuses: [
            { key: "backlog", label: "Backlog", category: "backlog" },
            { key: "done", label: "Done", category: "done" },
          ],
        }),
      },
      owner.cookie,
    );
    expect(missingMigrate.status).toBe(400);
    expect(missingMigrate.json.error).toBe("migrate_required");

    const put = await request(
      `/api/projects/${projectId}/statuses`,
      {
        method: "PUT",
        body: JSON.stringify({
          statuses: [
            { key: "backlog", label: "Ideas", category: "backlog", sort_order: 0 },
            { key: "building", label: "Building", category: "active", sort_order: 1 },
            { key: "done", label: "Shipped", category: "done", sort_order: 2 },
          ],
          migrate: { review: "building" },
        }),
      },
      owner.cookie,
    );
    expect(put.status).toBe(200);
    expect((put.json.statuses as Json[]).map((s) => s.key)).toEqual([
      "backlog",
      "building",
      "done",
    ]);
    expect((put.json.statuses as Json[])[0].label).toBe("Ideas");

    const kanban = await request(`/api/projects/${projectId}/kanban`, {}, owner.cookie);
    expect(kanban.status).toBe(200);
    const cols = kanban.json.columns as Record<string, Json[]>;
    expect(cols.building?.some((t) => t.title === "In review lane")).toBe(true);
    expect(cols.review).toBeUndefined();

    const badStatus = await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({ title: "Nope", type: "task", status: "review" }),
      },
      owner.cookie,
    );
    expect(badStatus.status).toBe(400);
  });
});

describe("A9 milestone_id filter", () => {
  it("lists child tasks by milestone_id", async () => {
    const owner = await register("MsOwner", { admin: true });
    const clientId = await createClient(owner.cookie, "MsCo");
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "MsProj", client_id: clientId }) },
      owner.cookie,
    );
    const projectId = (proj.json.project as Json).id as string;
    const ms = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "Parent", type: "milestone" }) },
      owner.cookie,
    );
    const milestoneId = (ms.json.ticket as Json).id as string;
    await request(
      `/api/projects/${projectId}/tickets`,
      {
        method: "POST",
        body: JSON.stringify({ title: "Child", type: "task", milestone_id: milestoneId }),
      },
      owner.cookie,
    );
    await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "Other", type: "task" }) },
      owner.cookie,
    );
    const listed = await request(
      `/api/projects/${projectId}/tickets?milestone_id=${milestoneId}`,
      {},
      owner.cookie,
    );
    expect(listed.status).toBe(200);
    const tickets = listed.json.tickets as Json[];
    expect(tickets.map((t) => t.title)).toEqual(["Child"]);
  });
});

describe("ticket FS dependencies", () => {
  async function seedProject(cookie: string) {
    const clientId = await createClient(cookie);
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "DepProj", client_id: clientId }) },
      cookie,
    );
    return (proj.json.project as Json).id as string;
  }

  async function createTask(cookie: string, projectId: string, title: string) {
    const res = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title, type: "task" }) },
      cookie,
    );
    expect(res.status).toBe(201);
    return res.json.ticket as Json;
  }

  it("sets blockers, rejects cycles and parent-as-FS, dual-reads soft marker", async () => {
    const owner = await register("DepOwner", { admin: true });
    const projectId = await seedProject(owner.cookie);
    const a = await createTask(owner.cookie, projectId, "A");
    const b = await createTask(owner.cookie, projectId, "B");
    const c = await createTask(owner.cookie, projectId, "C");

    const put = await request(
      `/api/tickets/${b.id}/dependencies`,
      {
        method: "PUT",
        body: JSON.stringify({ blocker_ids: [a.id as string] }),
      },
      owner.cookie,
    );
    expect(put.status).toBe(200);
    expect(put.json.blocker_ids).toEqual([a.id]);

    const got = await request(`/api/tickets/${b.id}`, {}, owner.cookie);
    expect(got.status).toBe(200);
    expect((got.json.ticket as Json).blocker_ids).toEqual([a.id]);

    // cycle A←B when B already blocked by A
    await request(
      `/api/tickets/${c.id}/dependencies`,
      { method: "PUT", body: JSON.stringify({ blocker_ids: [b.id as string] }) },
      owner.cookie,
    );
    const cycle = await request(
      `/api/tickets/${a.id}/dependencies`,
      {
        method: "PUT",
        body: JSON.stringify({ blocker_ids: [c.id as string] }),
      },
      owner.cookie,
    );
    expect(cycle.status).toBe(400);
    expect(cycle.json.error).toBe("dependency_cycle");

    const ms = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "Mile", type: "milestone" }) },
      owner.cookie,
    );
    const milestoneId = (ms.json.ticket as Json).id as string;
    const child = await createTask(owner.cookie, projectId, "Child");
    await request(
      `/api/tickets/${child.id}`,
      { method: "PATCH", body: JSON.stringify({ milestone_id: milestoneId }) },
      owner.cookie,
    );
    const parentFs = await request(
      `/api/tickets/${child.id}/dependencies`,
      {
        method: "PUT",
        body: JSON.stringify({ blocker_ids: [milestoneId] }),
      },
      owner.cookie,
    );
    expect(parentFs.status).toBe(400);
    expect(parentFs.json.error).toBe("parent_not_fs");

    // dual-read soft marker
    const soft = await createTask(owner.cookie, projectId, "Soft");
    await request(
      `/api/tickets/${soft.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          description: `Work\n\n<!-- blocked-by:${a.id} -->\n`,
        }),
      },
      owner.cookie,
    );
    const softGot = await request(`/api/tickets/${soft.id}`, {}, owner.cookie);
    expect((softGot.json.ticket as Json).blocker_ids).toEqual([a.id]);
  });

  it("clears edges and unblocks successor when blocker reaches done", async () => {
    const owner = await register("UnblockOwner", { admin: true });
    const projectId = await seedProject(owner.cookie);
    const blocker = await createTask(owner.cookie, projectId, "Blocker");
    const successor = await createTask(owner.cookie, projectId, "Successor");

    await request(
      `/api/tickets/${successor.id}/dependencies`,
      {
        method: "PUT",
        body: JSON.stringify({ blocker_ids: [blocker.id as string] }),
      },
      owner.cookie,
    );
    await request(
      `/api/tickets/${successor.id}`,
      { method: "PATCH", body: JSON.stringify({ status: "blocked" }) },
      owner.cookie,
    );

    const baseline = await request("/api/agent/events?limit=500", {}, owner.cookie);
    const afterId = (baseline.json.events as Json[]).at(-1)?.id as string | undefined;

    const done = await request(
      `/api/tickets/${blocker.id}`,
      { method: "PATCH", body: JSON.stringify({ status: "done" }) },
      owner.cookie,
    );
    expect(done.status).toBe(200);

    const after = await request(`/api/tickets/${successor.id}`, {}, owner.cookie);
    expect(after.status).toBe(200);
    const t = after.json.ticket as Json;
    expect(t.status).toBe("in_progress");
    expect(t.blocker_ids).toEqual([]);

    const pullPath = afterId
      ? `/api/agent/events?after_id=${afterId}&limit=50`
      : "/api/agent/events?limit=50";
    const events = await request(pullPath, {}, owner.cookie);
    expect(events.status).toBe(200);
    const list = events.json.events as Json[];
    const cleared = list.find(
      (e) =>
        e.ticket_id === successor.id &&
        e.event_type === "ticket_updated" &&
        (e.payload as Json)?.dependency_cleared === true,
    );
    expect(cleared).toBeTruthy();
    expect((cleared!.payload as Json).unblocked_from).toEqual([blocker.id]);
    expect((cleared!.payload as Json).status).toBe("in_progress");
  });
});

describe("A8 flow-gates", () => {
  it("requires auth and reports in_progress / flow_active existence", async () => {
    const anon = await request("/api/agent/flow-gates");
    expect(anon.status).toBe(401);

    const owner = await register("GateOwner", { admin: true });
    const authed = await request("/api/agent/flow-gates", {}, owner.cookie);
    expect(authed.status).toBe(200);
    expect(typeof authed.json.in_progress).toBe("boolean");
    expect(typeof authed.json.flow_active).toBe("boolean");

    const clientId = await createClient(owner.cookie, "GateCo");
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "GateProj", client_id: clientId }) },
      owner.cookie,
    );
    const projectId = (proj.json.project as Json).id as string;
    const created = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "Flow", type: "task" }) },
      owner.cookie,
    );
    const ticketId = (created.json.ticket as Json).id as string;

    const moved = await request(
      `/api/tickets/${ticketId}`,
      { method: "PATCH", body: JSON.stringify({ status: "review" }) },
      owner.cookie,
    );
    expect(moved.status).toBe(200);
    const review = await request("/api/agent/flow-gates", {}, owner.cookie);
    expect(review.json.flow_active).toBe(true);

    await request(
      `/api/tickets/${ticketId}`,
      { method: "PATCH", body: JSON.stringify({ status: "in_progress" }) },
      owner.cookie,
    );
    const active = await request("/api/agent/flow-gates", {}, owner.cookie);
    expect(active.json.in_progress).toBe(true);
    expect(active.json.flow_active).toBe(true);
  });
});

describe("POST /api/agent/prompts (manual_prompt)", () => {
  async function seedPromptProject(ownerCookie: string) {
    const clientId = await createClient(ownerCookie);
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "PromptProj", client_id: clientId }) },
      ownerCookie,
    );
    return {
      clientId,
      projectId: (proj.json.project as Json).id as string,
    };
  }

  async function addProjectMember(
    ownerCookie: string,
    clientId: string,
    projectId: string,
    userId: string,
    lane?: string,
  ) {
    const clientAdd = await request(
      `/api/clients/${clientId}/members`,
      { method: "POST", body: JSON.stringify({ user_id: userId, role: "member" }) },
      ownerCookie,
    );
    expect(clientAdd.status).toBe(201);
    const projAdd = await request(
      `/api/projects/${projectId}/members`,
      {
        method: "POST",
        body: JSON.stringify({ user_id: userId, role: "member", ...(lane ? { lane } : {}) }),
      },
      ownerCookie,
    );
    expect(projAdd.status).toBe(201);
  }

  it("requires auth and validates body", async () => {
    const anon = await request("/api/agent/prompts", {
      method: "POST",
      body: JSON.stringify({ project_id: "x", target: "a", prompt: "hi" }),
    });
    expect(anon.status).toBe(401);

    const owner = await register("PromptAuth", { admin: true });
    const { projectId } = await seedPromptProject(owner.cookie);
    const missing = await request(
      "/api/agent/prompts",
      { method: "POST", body: JSON.stringify({ project_id: projectId }) },
      owner.cookie,
    );
    expect(missing.status).toBe(400);
    expect(missing.json.error).toBe("invalid_body");
  });

  it("appends manual_prompt by name and surfaces on events tail", async () => {
    const owner = await register("PromptOwner", { admin: true });
    const target = await register("PromptTarget");
    const { clientId, projectId } = await seedPromptProject(owner.cookie);
    await addProjectMember(owner.cookie, clientId, projectId, target.userId, "developer");

    const baseline = await request("/api/agent/events?limit=500", {}, owner.cookie);
    const afterId = (baseline.json.events as Json[]).at(-1)?.id as string | undefined;

    const created = await request(
      `/api/projects/${projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "Scoped", type: "task" }) },
      owner.cookie,
    );
    const ticketId = (created.json.ticket as Json).id as string;

    const res = await request(
      "/api/agent/prompts",
      {
        method: "POST",
        body: JSON.stringify({
          project_id: projectId,
          target: "PromptTarget",
          prompt: "Please catch up",
          ticket_id: ticketId,
        }),
      },
      owner.cookie,
    );
    expect(res.status).toBe(201);
    expect(typeof res.json.id).toBe("string");
    expect(typeof res.json.at).toBe("string");

    const pullPath = afterId
      ? `/api/agent/events?after_id=${afterId}&limit=50`
      : "/api/agent/events?limit=50";
    const pull = await request(pullPath, {}, owner.cookie);
    const events = (pull.json.events as Json[]).filter(
      (e) => e.event_type === "manual_prompt" && e.id === res.json.id,
    );
    expect(events).toHaveLength(1);
    const ev = events[0]!;
    expect(ev.project_id).toBe(projectId);
    expect(ev.ticket_id).toBe(ticketId);
    expect(ev.actor_user_id).toBe(owner.userId);
    expect(ev.assignee_user_id).toBe(target.userId);
    expect(ev.payload).toEqual({
      prompt: "Please catch up",
      target: "PromptTarget",
      target_user_id: target.userId,
    });
  });

  it("resolves target by user_id UUID and rejects non-members", async () => {
    const owner = await register("PromptUuidOwner", { admin: true });
    const member = await register("PromptUuidMember");
    const outsider = await register("PromptOutsider");
    const { clientId, projectId } = await seedPromptProject(owner.cookie);
    await addProjectMember(owner.cookie, clientId, projectId, member.userId);

    const byId = await request(
      "/api/agent/prompts",
      {
        method: "POST",
        body: JSON.stringify({
          project_id: projectId,
          target: member.userId,
          prompt: "uuid wake",
        }),
      },
      owner.cookie,
    );
    expect(byId.status).toBe(201);
    expect(byId.json.id).toBeTruthy();

    const badTarget = await request(
      "/api/agent/prompts",
      {
        method: "POST",
        body: JSON.stringify({
          project_id: projectId,
          target: outsider.userId,
          prompt: "nope",
        }),
      },
      owner.cookie,
    );
    expect(badTarget.status).toBe(400);
    expect(badTarget.json.error).toBe("invalid_target");

    const asOutsider = await request(
      "/api/agent/prompts",
      {
        method: "POST",
        body: JSON.stringify({
          project_id: projectId,
          target: member.userId,
          prompt: "nope",
        }),
      },
      outsider.cookie,
    );
    expect(asOutsider.status).toBe(403);

    const other = await register("OtherProjOwner", { admin: true });
    const otherSeed = await seedPromptProject(other.cookie);
    const ticket = await request(
      `/api/projects/${otherSeed.projectId}/tickets`,
      { method: "POST", body: JSON.stringify({ title: "Other", type: "task" }) },
      other.cookie,
    );
    const badTicket = await request(
      "/api/agent/prompts",
      {
        method: "POST",
        body: JSON.stringify({
          project_id: projectId,
          target: member.userId,
          prompt: "wrong ticket project",
          ticket_id: (ticket.json.ticket as Json).id,
        }),
      },
      owner.cookie,
    );
    expect(badTicket.status).toBe(400);
    expect(badTicket.json.error).toBe("invalid_ticket");
  });
});

describe("Done ticket purge", () => {
  it("purges done tickets after 28 days with linked resources and keeps archive filter", async () => {
    const { cookie } = await register("Purger", { admin: true });
    const clientId = await createClient(cookie, "PurgeCo");
    const proj = await request(
      "/api/projects",
      { method: "POST", body: JSON.stringify({ name: "PurgeProj", client_id: clientId }) },
      cookie,
    );
    const projectId = (proj.json.project as Json).id as string;

    const mk = async (title: string, type: "task" | "milestone", status: string) => {
      const res = await request(
        `/api/projects/${projectId}/tickets`,
        { method: "POST", body: JSON.stringify({ title, type, status }) },
        cookie,
      );
      expect(res.status).toBe(201);
      return res.json.ticket as Json;
    };

    const staleTask = await mk("StaleDone", "task", "done");
    const recentDone = await mk("RecentDone", "task", "done");
    const archivedNotPurged = await mk("Archived8d", "task", "done");
    const oldActive = await mk("OldActive", "task", "in_progress");
    const staleMs = await mk("StaleMilestone", "milestone", "done");
    const child = await mk("ChildOfMs", "task", "in_progress");
    const parentMs = await mk("KeepParentMs", "milestone", "in_progress");
    const staleChild = await mk("StaleChild", "task", "done");

    const patchChild = await request(
      `/api/tickets/${child.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          milestone_id: staleMs.id,
          version: child.version,
        }),
      },
      cookie,
    );
    expect(patchChild.status).toBe(200);
    const patchStaleChild = await request(
      `/api/tickets/${staleChild.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          milestone_id: parentMs.id,
          version: staleChild.version,
        }),
      },
      cookie,
    );
    expect(patchStaleChild.status).toBe(200);

    const beforeComment = await request(`/api/tickets/${staleTask.id}`, {}, cookie);
    const comment = await request(
      `/api/tickets/${staleTask.id}/comments`,
      { method: "POST", body: JSON.stringify({ body: "keep clock" }) },
      cookie,
    );
    expect(comment.status).toBe(201);
    const afterComment = await request(`/api/tickets/${staleTask.id}`, {}, cookie);
    expect((afterComment.json.ticket as Json).updated_at).toBe(
      (beforeComment.json.ticket as Json).updated_at,
    );

    const form = new FormData();
    form.append("file", new File(["purge-bytes"], "gone.txt", { type: "text/plain" }));
    const upload = await request(
      `/api/tickets/${staleTask.id}/files`,
      { method: "POST", body: form },
      cookie,
    );
    expect(upload.status).toBe(201);
    const fileId = (upload.json.file as Json).id as string;
    const fileMeta = await env.DB.prepare(`SELECT r2_key FROM files WHERE id = ?`)
      .bind(fileId)
      .first<{ r2_key: string }>();
    expect(fileMeta?.r2_key).toBeTruthy();

    const pending = await request(
      `/api/tickets/${staleTask.id}/files/upload-url`,
      {
        method: "POST",
        body: JSON.stringify({
          filename: "pending.bin",
          mime: "application/octet-stream",
          size: 4,
        }),
      },
      cookie,
    );
    expect(pending.status).toBe(201);
    const pendingKey = pending.json.r2_key as string;
    await env.FILES.put(pendingKey, "abcd");

    const blocker = await mk("Blocker", "task", "in_progress");
    const dep = await request(
      `/api/tickets/${staleTask.id}/dependencies`,
      { method: "PUT", body: JSON.stringify({ blocker_ids: [blocker.id] }) },
      cookie,
    );
    expect(dep.status).toBe(200);

    const age = async (id: unknown, days: number) => {
      const at = new Date(Date.now() - days * 86400_000).toISOString();
      await env.DB.prepare(`UPDATE tickets SET updated_at = ? WHERE id = ?`)
        .bind(at, id)
        .run();
    };
    await age(staleTask.id, 29);
    await age(archivedNotPurged.id, 8);
    await age(oldActive.id, 40);
    await age(staleMs.id, 30);
    await age(staleChild.id, 29);
    await age(recentDone.id, 1);

    const worker = await import("../src/index");
    await worker.default.scheduled(
      { scheduledTime: Date.now(), cron: "0 * * * *", noRetry() {} },
      env,
      { waitUntil() {}, passThroughOnException() {} },
    );

    const gone = await request(`/api/tickets/${staleTask.id}`, {}, cookie);
    expect(gone.status).toBe(404);
    const goneMs = await request(`/api/tickets/${staleMs.id}`, {}, cookie);
    expect(goneMs.status).toBe(404);
    const goneChild = await request(`/api/tickets/${staleChild.id}`, {}, cookie);
    expect(goneChild.status).toBe(404);

    const keepRecent = await request(`/api/tickets/${recentDone.id}`, {}, cookie);
    expect(keepRecent.status).toBe(200);
    const keepArchived = await request(`/api/tickets/${archivedNotPurged.id}`, {}, cookie);
    expect(keepArchived.status).toBe(200);
    const keepActive = await request(`/api/tickets/${oldActive.id}`, {}, cookie);
    expect(keepActive.status).toBe(200);
    const keepParent = await request(`/api/tickets/${parentMs.id}`, {}, cookie);
    expect(keepParent.status).toBe(200);
    const keepChild = await request(`/api/tickets/${child.id}`, {}, cookie);
    expect(keepChild.status).toBe(200);
    expect((keepChild.json.ticket as Json).milestone_id).toBeNull();

    const orphanComments = await env.DB.prepare(
      `SELECT id FROM comments WHERE entity_type = 'ticket' AND entity_id = ?`,
    )
      .bind(staleTask.id)
      .first();
    expect(orphanComments).toBeNull();
    const orphanFiles = await env.DB.prepare(
      `SELECT id FROM files WHERE entity_type = 'ticket' AND entity_id = ?`,
    )
      .bind(staleTask.id)
      .first();
    expect(orphanFiles).toBeNull();
    const orphanPending = await env.DB.prepare(
      `SELECT id FROM pending_uploads WHERE ticket_id = ?`,
    )
      .bind(staleTask.id)
      .first();
    expect(orphanPending).toBeNull();
    const orphanActs = await env.DB.prepare(
      `SELECT id FROM ticket_activities WHERE ticket_id = ?`,
    )
      .bind(staleTask.id)
      .first();
    expect(orphanActs).toBeNull();
    const orphanDeps = await env.DB.prepare(
      `SELECT successor_id FROM ticket_dependencies WHERE successor_id = ? OR blocker_id = ?`,
    )
      .bind(staleTask.id, staleTask.id)
      .first();
    expect(orphanDeps).toBeNull();
    const orphanEvents = await env.DB.prepare(
      `SELECT id FROM agent_event_log WHERE ticket_id = ?`,
    )
      .bind(staleTask.id)
      .first();
    expect(orphanEvents).toBeNull();
    expect(await env.FILES.head(fileMeta!.r2_key)).toBeNull();
    expect(await env.FILES.head(pendingKey)).toBeNull();

    const kanban = await request(`/api/projects/${projectId}/kanban`, {}, cookie);
    const doneCol = (kanban.json.columns as Record<string, Json[]>).done;
    expect(doneCol.some((t) => t.id === archivedNotPurged.id)).toBe(false);
    expect(doneCol.some((t) => t.id === recentDone.id)).toBe(true);
  });
});

describe("POST /api/agent/hitl-mail (Cloudflare send_email)", () => {
  it("requires session auth, validates body, and sends via HITL_EMAIL binding", async () => {
    const anon = await request("/api/agent/hitl-mail", {
      method: "POST",
      body: JSON.stringify({
        to: "eric@example.com",
        subject: "[factory HITL] waiting_for_approval",
        text: "HITL body",
      }),
    });
    expect(anon.status).toBe(401);

    const bot = await register("GatewayBot");

    const invalid = await request(
      "/api/agent/hitl-mail",
      {
        method: "POST",
        body: JSON.stringify({ to: "not-an-email", subject: "", text: "" }),
      },
      bot.cookie,
    );
    expect(invalid.status).toBe(400);
    expect(invalid.json.error).toBe("invalid_body");

    const sent = await request(
      "/api/agent/hitl-mail",
      {
        method: "POST",
        body: JSON.stringify({
          to: "eric@example.com",
          from: "hitl@askwho.net",
          subject: "[factory HITL] waiting_for_approval · 12345678",
          text: "HITL: waiting_for_approval\nticket_id: 12345678",
        }),
      },
      bot.cookie,
    );
    expect(sent.status).toBe(200);
    expect(sent.json.ok).toBe(true);
    expect(typeof sent.json.message_id).toBe("string");
  });
});

describe("A15 People/settings → runtime-config", () => {
  it("enforces unique client name and resolves by-name", async () => {
    const a = await register("NameOwner", { admin: true });
    const b = await register("NameOther", { admin: true });
    const spaceName = `UniqueSpace_${crypto.randomUUID().slice(0, 8)}`;
    const first = await request(
      "/api/clients",
      { method: "POST", body: JSON.stringify({ name: spaceName }) },
      a.cookie,
    );
    expect(first.status).toBe(201);
    const clientId = (first.json.client as Json).id as string;

    const dup = await request(
      "/api/clients",
      { method: "POST", body: JSON.stringify({ name: spaceName.toLowerCase() }) },
      b.cookie,
    );
    expect(dup.status).toBe(409);
    expect(dup.json.error).toBe("name_taken");

    const byName = await request(
      `/api/clients/by-name/${encodeURIComponent(spaceName)}`,
      {},
      a.cookie,
    );
    expect(byName.status).toBe(200);
    expect((byName.json.client as Json).id).toBe(clientId);

    const denied = await request(
      `/api/clients/by-name/${encodeURIComponent(spaceName)}`,
      {},
      b.cookie,
    );
    expect(denied.status).toBe(403);
  });

  it("stores agent_type, project git, agent-settings and composes runtime-config", async () => {
    const owner = await register("RtOwner", { admin: true });
    const pmBot = await register("PmBot");
    const appBot = await register("app");
    const kmBot = await register("km");
    const spaceName = `RtSpace_${crypto.randomUUID().slice(0, 8)}`;
    const clientId = await createClient(owner.cookie, spaceName);

    const addPm = await request(
      `/api/clients/${clientId}/members`,
      {
        method: "POST",
        body: JSON.stringify({
          user_id: pmBot.userId,
          role: "member",
          lane: "pm",
          agent_type: "sessions",
        }),
      },
      owner.cookie,
    );
    expect(addPm.status).toBe(201);
    expect((addPm.json.member as Json).agent_type).toBe("sessions");
    expect((addPm.json.member as Json).lane).toBe("pm");

    const addApp = await request(
      `/api/clients/${clientId}/members`,
      {
        method: "POST",
        body: JSON.stringify({
          user_id: appBot.userId,
          role: "member",
          lane: null,
          agent_type: "sessions",
        }),
      },
      owner.cookie,
    );
    expect(addApp.status).toBe(201);

    const addKm = await request(
      `/api/clients/${clientId}/members`,
      {
        method: "POST",
        body: JSON.stringify({
          user_id: kmBot.userId,
          role: "member",
          lane: "km",
          agent_type: "sessions",
        }),
      },
      owner.cookie,
    );
    expect(addKm.status).toBe(201);

    const proj = await request(
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          name: "App",
          client_id: clientId,
          git_repo_url: "https://github.com/example/app.git",
          repo_id: "app",
        }),
      },
      owner.cookie,
    );
    expect(proj.status).toBe(201);
    expect((proj.json.project as Json).git_repo_url).toBe(
      "https://github.com/example/app.git",
    );
    expect((proj.json.project as Json).repo_id).toBe("app");
    expect((proj.json.project as Json).mode ?? null).toBeNull();

    const badMode = await request(
      `/api/projects/${(proj.json.project as Json).id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ mode: "staging" }),
      },
      owner.cookie,
    );
    expect(badMode.status).toBe(400);
    expect(badMode.json.error).toBe("invalid_mode");

    const setDev = await request(
      `/api/projects/${(proj.json.project as Json).id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ mode: "development" }),
      },
      owner.cookie,
    );
    expect(setDev.status).toBe(200);
    expect((setDev.json.project as Json).mode).toBe("development");

    const ops = await request(
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          name: "ops-svc",
          client_id: clientId,
          git_repo_url: "https://github.com/example/ops.git",
          repo_id: "ops-svc",
          mode: "operations",
        }),
      },
      owner.cookie,
    );
    expect(ops.status).toBe(201);
    expect((ops.json.project as Json).mode).toBe("operations");

    const otherDev = await request(
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          name: "crewrp",
          client_id: clientId,
          git_repo_url: "https://github.com/example/crewrp.git",
          repo_id: "crewrp",
          mode: "development",
        }),
      },
      owner.cookie,
    );
    expect(otherDev.status).toBe(201);

    const settings = await request(
      `/api/clients/${clientId}/agent-settings`,
      {
        method: "PUT",
        body: JSON.stringify({
          runtime: {
            poll_interval_ms: 5000,
            pool_size: 2,
            org_wiki: {
              git_repo_url: "https://github.com/example/wiki.git",
              repo_id: "custom-wiki",
            },
          },
          schedules: [
            {
              id: "pm-check",
              cron: "0 * * * *",
              prompt: "checkpoint",
              agents: ["pm"],
            },
          ],
        }),
      },
      owner.cookie,
    );
    expect(settings.status).toBe(200);
    expect((settings.json.runtime as Json).pool_size).toBe(2);
    expect((settings.json.schedules as Json[]).length).toBe(1);

    const composed = await request(
      `/api/agent/runtime-config?client_names=${encodeURIComponent(spaceName)}`,
      {},
      owner.cookie,
    );
    expect(composed.status).toBe(200);
    expect(composed.json.factory_base_url).toBeTruthy();
    expect((composed.json.settings as Json).client_ids).toEqual([clientId]);
    expect((composed.json.settings as Json).poll_interval_ms).toBe(5000);
    expect((composed.json.schedules as Json[] | undefined) ?? (composed.json.settings as Json).schedules).toBeTruthy();
    const schedules = (composed.json.settings as Json).schedules as Json[];
    expect(schedules[0].id).toBe("pm-check");
    const repos = composed.json.repos as Json[];
    expect(repos.map((r) => r.id).sort()).toEqual(["app", "crewrp", "ops-svc", "org-wiki"]);
    expect(repos.find((r) => r.id === "org-wiki")?.git_repo_url).toBe(
      "https://github.com/example/wiki.git",
    );
    expect(repos.find((r) => r.id === "org-wiki")?.project_id).toBeUndefined();
    const agents = composed.json.agents as Json[];
    const pm = agents.find((a) => a.user_id === pmBot.userId);
    expect(pm?.type).toBe("sessions");
    expect(pm?.persona).toBe("pm");
    expect(pm?.repo_ids).toBeUndefined();
    expect(pm?.primary_repo).toBeUndefined();
    expect(
      ((pm?.roadmaps as Json[] | undefined) ?? []).map((r) => r.repo_id).sort(),
    ).toEqual(["app", "crewrp"]);
    const appAgent = agents.find((a) => a.user_id === appBot.userId);
    expect(appAgent?.type).toBe("sessions");
    expect(appAgent?.persona).toBe("app");
    expect(appAgent?.repo_ids).toEqual(["app"]);
    expect(appAgent?.primary_repo).toBe("app");
    expect(appAgent?.roadmaps).toBeUndefined();

    // A19: lane=developer → persona = users.name (IC workspace, not shared "developer")
    const patchDevLane = await request(
      `/api/clients/${clientId}/members/${appBot.userId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ lane: "developer" }),
      },
      owner.cookie,
    );
    expect(patchDevLane.status).toBe(200);
    const composedDev = await request(
      `/api/agent/runtime-config?client_names=${encodeURIComponent(spaceName)}`,
      {},
      owner.cookie,
    );
    expect(composedDev.status).toBe(200);
    const appAsDev = (composedDev.json.agents as Json[]).find(
      (a) => a.user_id === appBot.userId,
    );
    expect(appAsDev?.persona).toBe("app");
    expect(appAsDev?.repo_ids).toEqual(["app"]);

    const km = agents.find((a) => a.user_id === kmBot.userId);
    expect(km?.type).toBe("sessions");
    expect(km?.persona).toBe("km");
    expect(km?.repo_ids).toEqual(["org-wiki"]);
    expect(km?.primary_repo).toBe("org-wiki");
    expect(km?.roadmaps).toBeUndefined();
  });

  it("merges multi-Space runtime (max/min) and schedules by id", async () => {
    const owner = await register("MergeOwner", { admin: true });
    const nameA = `MergeA_${crypto.randomUUID().slice(0, 8)}`;
    const nameB = `MergeB_${crypto.randomUUID().slice(0, 8)}`;
    const idA = await createClient(owner.cookie, nameA);
    const idB = await createClient(owner.cookie, nameB);

    const putA = await request(
      `/api/clients/${idA}/agent-settings`,
      {
        method: "PUT",
        body: JSON.stringify({
          runtime: {
            pool_size: 4,
            max_active_per_persona: 1,
            debounce_ms: 2000,
            poll_interval_ms: 5000,
            success_checks: ["a"],
          },
          schedules: [
            {
              id: "pm-checkpoint",
              cron: "5,20,35,50 * * * *",
              prompt: "checkpoint",
              agents: ["pm"],
              gates: ["flow_active"],
            },
          ],
        }),
      },
      owner.cookie,
    );
    expect(putA.status).toBe(200);

    const putB = await request(
      `/api/clients/${idB}/agent-settings`,
      {
        method: "PUT",
        body: JSON.stringify({
          runtime: {
            pool_size: 12,
            max_active_per_persona: 4,
            debounce_ms: 1000,
            poll_interval_ms: 3000,
            success_checks: ["a", "b"],
          },
          schedules: [
            {
              id: "pm-checkpoint",
              cron: "5,20,35,50 * * * *",
              prompt: "checkpoint",
              agents: ["pm", "ta"],
              gates: ["in_progress"],
              success_checks: ["s1"],
            },
            {
              id: "km-wiki",
              cron: "30 23 * * *",
              prompt: "wiki",
              agents: ["km"],
            },
          ],
        }),
      },
      owner.cookie,
    );
    expect(putB.status).toBe(200);

    const composed = await request(
      `/api/agent/runtime-config?client_names=${encodeURIComponent(nameA)}&client_names=${encodeURIComponent(nameB)}`,
      {},
      owner.cookie,
    );
    expect(composed.status).toBe(200);
    const settings = composed.json.settings as Json;
    expect(settings.client_ids).toEqual([idA, idB]);
    expect(settings.pool_size).toBe(12);
    expect(settings.max_active_per_persona).toBe(4);
    expect(settings.debounce_ms).toBe(1000);
    expect(settings.poll_interval_ms).toBe(3000);
    expect(settings.success_checks).toEqual(["a", "b"]);
    const schedules = settings.schedules as Json[];
    expect(schedules.map((s) => s.id)).toEqual(["pm-checkpoint", "km-wiki"]);
    expect(schedules[0].agents).toEqual(["pm", "ta"]);
    expect(schedules[0].gates).toEqual(["flow_active", "in_progress"]);
    expect(schedules[0].success_checks).toEqual(["s1"]);

    const clash = await request(
      `/api/clients/${idB}/agent-settings`,
      {
        method: "PUT",
        body: JSON.stringify({
          schedules: [
            {
              id: "pm-checkpoint",
              cron: "0 * * * *",
              prompt: "checkpoint",
              agents: ["pm"],
            },
          ],
        }),
      },
      owner.cookie,
    );
    expect(clash.status).toBe(200);
    const bad = await request(
      `/api/agent/runtime-config?client_names=${encodeURIComponent(nameA)},${encodeURIComponent(nameB)}`,
      {},
      owner.cookie,
    );
    expect(bad.status).toBe(400);
    expect(bad.json.error).toBe("schedule_conflict");
  });
});


