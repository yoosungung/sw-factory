import { Hono } from "hono";
import type { AppVariables, Env } from "../env";
import { hashPassword, newId, nowIso } from "../lib/crypto";
import { asAdminFlag } from "../lib/users";
import { requireAuth } from "../middleware/auth";

export const adminRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

adminRoutes.use("*", requireAuth);

type AccountKind = "human" | "agent";

function requirePlatformAdmin(isAdmin: boolean) {
  return isAdmin;
}

function mapUser(u: {
  id: string;
  email: string;
  name: string;
  is_admin: number;
  account_kind: string;
  created_at: string;
}) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    is_admin: asAdminFlag(u.is_admin),
    account_kind: (u.account_kind === "agent" ? "agent" : "human") as AccountKind,
    created_at: u.created_at,
  };
}

adminRoutes.get("/users", async (c) => {
  const user = c.get("user");
  if (!requirePlatformAdmin(user.is_admin)) return c.json({ error: "forbidden" }, 403);

  const { results } = await c.env.DB.prepare(
    `SELECT id, email, name, is_admin, account_kind, created_at FROM users
     WHERE deleted_at IS NULL
     ORDER BY created_at ASC`,
  ).all<{
    id: string;
    email: string;
    name: string;
    is_admin: number;
    account_kind: string;
    created_at: string;
  }>();

  return c.json({ users: results.map(mapUser) });
});

adminRoutes.post("/users", async (c) => {
  const actor = c.get("user");
  if (!requirePlatformAdmin(actor.is_admin)) return c.json({ error: "forbidden" }, 403);

  const body = await c.req.json<{
    email?: string;
    name?: string;
    password?: string;
    account_kind?: string;
  }>();
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !name || password.length < 8 || body.account_kind !== "agent") {
    return c.json({ error: "invalid_input" }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, deleted_at, email_verified_at FROM users WHERE email = ?`,
  )
    .bind(email)
    .first<{ id: string; deleted_at: string | null; email_verified_at: string | null }>();
  if (existing && existing.email_verified_at && !existing.deleted_at) {
    return c.json({ error: "email_taken" }, 409);
  }

  const created_at = nowIso();
  const password_hash = await hashPassword(password, c.env.SESSION_SECRET);
  let userId: string;

  if (existing) {
    userId = existing.id;
    await c.env.DB.prepare(
      `UPDATE users SET password_hash = ?, name = ?, is_admin = 0, account_kind = 'agent',
        email_verified_at = ?, deleted_at = NULL WHERE id = ?`,
    )
      .bind(password_hash, name, created_at, userId)
      .run();
  } else {
    userId = newId();
    await c.env.DB.prepare(
      `INSERT INTO users (id, email, password_hash, name, is_admin, account_kind, email_verified_at, created_at)
       VALUES (?, ?, ?, ?, 0, 'agent', ?, ?)`,
    )
      .bind(userId, email, password_hash, name, created_at, created_at)
      .run();
  }

  const row = await c.env.DB.prepare(
    `SELECT id, email, name, is_admin, account_kind, created_at FROM users WHERE id = ?`,
  )
    .bind(userId)
    .first<{
      id: string;
      email: string;
      name: string;
      is_admin: number;
      account_kind: string;
      created_at: string;
    }>();
  return c.json({ user: mapUser(row!) }, 201);
});

adminRoutes.patch("/users/:id", async (c) => {
  const actor = c.get("user");
  if (!requirePlatformAdmin(actor.is_admin)) return c.json({ error: "forbidden" }, 403);

  const id = c.req.param("id");
  const body = await c.req.json<{
    is_admin?: boolean;
    account_kind?: string;
    name?: string;
    email?: string;
    password?: string;
  }>();

  const target = await c.env.DB.prepare(
    `SELECT id, is_admin, account_kind, deleted_at FROM users WHERE id = ?`,
  )
    .bind(id)
    .first<{ id: string; is_admin: number; account_kind: string; deleted_at: string | null }>();
  if (!target || target.deleted_at) return c.json({ error: "not_found" }, 404);

  const wantsKind =
    body.account_kind === "agent" || body.account_kind === "human";
  if (body.account_kind !== undefined && !wantsKind) {
    return c.json({ error: "invalid_input" }, 400);
  }

  let kind: AccountKind =
    target.account_kind === "agent" ? "agent" : "human";
  if (wantsKind) {
    kind = body.account_kind as AccountKind;
    await c.env.DB.prepare(`UPDATE users SET account_kind = ? WHERE id = ?`)
      .bind(kind, id)
      .run();
  }

  const isAgent = kind === "agent";
  const wantsProfile =
    body.name !== undefined || body.email !== undefined || body.password !== undefined;
  if (wantsProfile && !isAgent) return c.json({ error: "not_agent" }, 400);
  if (body.is_admin === undefined && !wantsProfile && !wantsKind) {
    return c.json({ error: "invalid_input" }, 400);
  }

  if (typeof body.is_admin === "boolean") {
    const wasAdmin = asAdminFlag(target.is_admin);
    if (wasAdmin && body.is_admin === false) {
      const owners = await c.env.DB.prepare(
        `SELECT COUNT(*) AS n FROM users WHERE is_admin = 1 AND deleted_at IS NULL`,
      ).first<{ n: number }>();
      if ((owners?.n ?? 0) <= 1) return c.json({ error: "last_admin" }, 400);
    }
    await c.env.DB.prepare(`UPDATE users SET is_admin = ? WHERE id = ?`)
      .bind(body.is_admin ? 1 : 0, id)
      .run();
  }

  if (isAgent) {
    if (typeof body.name === "string") {
      const name = body.name.trim();
      if (!name) return c.json({ error: "invalid_input" }, 400);
      await c.env.DB.prepare(`UPDATE users SET name = ? WHERE id = ?`).bind(name, id).run();
    }
    if (typeof body.email === "string") {
      const email = body.email.trim().toLowerCase();
      if (!email) return c.json({ error: "invalid_input" }, 400);
      const clash = await c.env.DB.prepare(
        `SELECT id FROM users WHERE email = ? AND id != ? AND deleted_at IS NULL`,
      )
        .bind(email, id)
        .first<{ id: string }>();
      if (clash) return c.json({ error: "email_taken" }, 409);
      await c.env.DB.prepare(`UPDATE users SET email = ? WHERE id = ?`).bind(email, id).run();
    }
    if (typeof body.password === "string") {
      if (body.password.length < 8) return c.json({ error: "invalid_input" }, 400);
      const password_hash = await hashPassword(body.password, c.env.SESSION_SECRET);
      await c.env.DB.batch([
        c.env.DB.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).bind(
          password_hash,
          id,
        ),
        c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(id),
      ]);
    }
  }

  const updated = await c.env.DB.prepare(
    `SELECT id, email, name, is_admin, account_kind, created_at FROM users WHERE id = ?`,
  )
    .bind(id)
    .first<{
      id: string;
      email: string;
      name: string;
      is_admin: number;
      account_kind: string;
      created_at: string;
    }>();

  return c.json({ user: mapUser(updated!) });
});

adminRoutes.delete("/users/:id", async (c) => {
  const actor = c.get("user");
  if (!requirePlatformAdmin(actor.is_admin)) return c.json({ error: "forbidden" }, 403);

  const id = c.req.param("id");
  const target = await c.env.DB.prepare(
    `SELECT id, account_kind, deleted_at FROM users WHERE id = ?`,
  )
    .bind(id)
    .first<{ id: string; account_kind: string; deleted_at: string | null }>();
  if (!target || target.deleted_at) return c.json({ error: "not_found" }, 404);
  if (target.account_kind !== "agent") return c.json({ error: "not_agent" }, 400);

  const deletedAt = nowIso();
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE users SET deleted_at = ? WHERE id = ?`).bind(deletedAt, id),
    c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(id),
    c.env.DB.prepare(`DELETE FROM client_members WHERE user_id = ?`).bind(id),
    c.env.DB.prepare(`DELETE FROM project_members WHERE user_id = ?`).bind(id),
  ]);

  return c.json({ ok: true });
});
