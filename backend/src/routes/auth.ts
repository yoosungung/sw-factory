import { Hono } from "hono";
import type { Env, AppVariables, User } from "../env";
import {
  clearSessionCookie,
  hashPassword,
  newId,
  nowIso,
  SESSION_DAYS,
  sessionCookie,
  verifyPassword,
} from "../lib/crypto";
import { emailDomainOf } from "../lib/email-domains";
import { publicAppUrl, sendPlainEmail } from "../lib/mail";
import { requireAuth } from "../middleware/auth";
import { asAdminFlag } from "../lib/users";

export const authRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const VERIFY_TTL_MS = 3600_000;

function publicUser(u: User) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    is_admin: !!u.is_admin,
    created_at: u.created_at,
  };
}

async function issueVerificationToken(
  db: D1Database,
  userId: string,
): Promise<{ token: string; expires_at: string }> {
  await db.prepare(`DELETE FROM email_verification_tokens WHERE user_id = ?`).bind(userId).run();
  const token = newId();
  const created_at = nowIso();
  const expires_at = new Date(Date.now() + VERIFY_TTL_MS).toISOString();
  await db
    .prepare(
      `INSERT INTO email_verification_tokens (token, user_id, expires_at, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .bind(token, userId, expires_at, created_at)
    .run();
  return { token, expires_at };
}

async function sendVerificationEmail(
  env: Env,
  email: string,
  token: string,
): Promise<{ ok: true } | { error: "email_binding_unavailable" }> {
  const link = `${publicAppUrl(env)}/verify?token=${encodeURIComponent(token)}`;
  const sent = await sendPlainEmail(env, {
    to: email,
    subject: "Verify your email",
    text: `Verify your email by opening this link (expires in 1 hour):\n\n${link}\n`,
  });
  if ("error" in sent) return { error: sent.error };
  return { ok: true };
}

async function createSession(c: {
  env: Env;
  header: (name: string, value: string) => void;
}, userId: string) {
  const sessionId = newId();
  const created_at = nowIso();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  await c.env.DB.prepare(
    `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
  )
    .bind(sessionId, userId, expires, created_at)
    .run();
  c.header("Set-Cookie", sessionCookie(sessionId, SESSION_DAYS * 86400));
}

authRoutes.post("/register", async (c) => {
  const body = await c.req.json<{ email?: string; password?: string; name?: string }>();
  const email = body.email?.trim().toLowerCase();
  const password = body.password ?? "";
  const name = body.name?.trim() ?? "";
  if (!email || !password || password.length < 8 || !name) {
    return c.json({ error: "invalid_input" }, 400);
  }

  const domain = emailDomainOf(email);
  if (!domain) return c.json({ error: "invalid_input" }, 400);

  const allowed = await c.env.DB.prepare(
    `SELECT 1 AS ok FROM client_email_domains WHERE domain = ? LIMIT 1`,
  )
    .bind(domain)
    .first();
  if (!allowed) return c.json({ error: "domain_not_allowed" }, 403);

  const existing = await c.env.DB.prepare(
    `SELECT id, email_verified_at, deleted_at, created_at FROM users WHERE email = ?`,
  )
    .bind(email)
    .first<{
      id: string;
      email_verified_at: string | null;
      deleted_at: string | null;
      created_at: string;
    }>();

  // Active verified emails are taken; unverified or soft-deleted reuse the same id.
  if (existing && existing.email_verified_at && !existing.deleted_at) {
    return c.json({ error: "email_taken" }, 409);
  }

  const password_hash = await hashPassword(password, c.env.SESSION_SECRET);
  const created_at = existing?.created_at ?? nowIso();
  let userId: string;

  if (existing) {
    userId = existing.id;
    await c.env.DB.prepare(
      `UPDATE users SET password_hash = ?, name = ?, email_verified_at = NULL WHERE id = ?`,
    )
      .bind(password_hash, name, userId)
      .run();
  } else {
    userId = newId();
    await c.env.DB.prepare(
      `INSERT INTO users (id, email, password_hash, name, created_at, email_verified_at)
       VALUES (?, ?, ?, ?, ?, NULL)`,
    )
      .bind(userId, email, password_hash, name, created_at)
      .run();
  }

  const { token } = await issueVerificationToken(c.env.DB, userId);
  const mailed = await sendVerificationEmail(c.env, email, token);
  if ("error" in mailed) {
    return c.json({ error: mailed.error }, 503);
  }

  const payload: Record<string, unknown> = {
    user: publicUser({
      id: userId,
      email,
      name,
      is_admin: false,
      created_at,
    }),
    pending_verification: true,
  };
  if (c.env.EXPOSE_VERIFY_TOKEN === "1") {
    payload.verification_token = token;
  }

  return c.json(payload, 201);
});

authRoutes.post("/verify", async (c) => {
  const body = await c.req.json<{ token?: string }>();
  const token = body.token?.trim() ?? "";
  if (!token) return c.json({ error: "invalid_input" }, 400);

  const row = await c.env.DB.prepare(
    `SELECT t.token, t.user_id, t.expires_at, u.email, u.name, u.is_admin, u.created_at, u.email_verified_at
     FROM email_verification_tokens t
     JOIN users u ON u.id = t.user_id
     WHERE t.token = ?`,
  )
    .bind(token)
    .first<{
      token: string;
      user_id: string;
      expires_at: string;
      email: string;
      name: string;
      is_admin: number | boolean;
      created_at: string;
      email_verified_at: string | null;
    }>();

  if (!row) return c.json({ error: "invalid_token" }, 400);
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await c.env.DB.prepare(`DELETE FROM email_verification_tokens WHERE token = ?`)
      .bind(token)
      .run();
    return c.json({ error: "invalid_token" }, 400);
  }

  const verifiedAt = nowIso();
  const domain = emailDomainOf(row.email);

  const stmts = [
    c.env.DB.prepare(
      `UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), deleted_at = NULL WHERE id = ?`,
    ).bind(verifiedAt, row.user_id),
    c.env.DB.prepare(`DELETE FROM email_verification_tokens WHERE user_id = ?`).bind(
      row.user_id,
    ),
  ];

  if (domain) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT OR IGNORE INTO client_members (client_id, user_id, role)
         SELECT client_id, ?, 'member' FROM client_email_domains WHERE domain = ?`,
      ).bind(row.user_id, domain),
    );
  }

  await c.env.DB.batch(stmts);
  await createSession(c, row.user_id);

  return c.json({
    user: publicUser({
      id: row.user_id,
      email: row.email,
      name: row.name,
      is_admin: asAdminFlag(row.is_admin),
      created_at: row.created_at,
    }),
  });
});

authRoutes.post("/resend-verification", async (c) => {
  const body = await c.req.json<{ email?: string }>();
  const email = body.email?.trim().toLowerCase() ?? "";
  if (!email) return c.json({ error: "invalid_input" }, 400);

  const row = await c.env.DB.prepare(
    `SELECT id, email_verified_at FROM users WHERE email = ?`,
  )
    .bind(email)
    .first<{ id: string; email_verified_at: string | null }>();

  // Avoid account enumeration; pending verify only (soft-delete rejoin clears verified_at)
  if (!row || row.email_verified_at) {
    return c.json({ ok: true });
  }

  const { token } = await issueVerificationToken(c.env.DB, row.id);
  const mailed = await sendVerificationEmail(c.env, email, token);
  if ("error" in mailed) {
    return c.json({ error: mailed.error }, 503);
  }
  return c.json({ ok: true });
});

async function issuePasswordResetToken(
  db: D1Database,
  userId: string,
): Promise<{ token: string }> {
  await db.prepare(`DELETE FROM password_reset_tokens WHERE user_id = ?`).bind(userId).run();
  const token = newId();
  const created_at = nowIso();
  const expires_at = new Date(Date.now() + VERIFY_TTL_MS).toISOString();
  await db
    .prepare(
      `INSERT INTO password_reset_tokens (token, user_id, expires_at, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .bind(token, userId, expires_at, created_at)
    .run();
  return { token };
}

async function sendPasswordResetEmail(
  env: Env,
  email: string,
  token: string,
): Promise<{ ok: true } | { error: "email_binding_unavailable" }> {
  const link = `${publicAppUrl(env)}/reset-password?token=${encodeURIComponent(token)}`;
  const sent = await sendPlainEmail(env, {
    to: email,
    subject: "Reset your password",
    text: `Reset your password by opening this link (expires in 1 hour):\n\n${link}\n`,
  });
  if ("error" in sent) return { error: sent.error };
  return { ok: true };
}

authRoutes.post("/forgot-password", async (c) => {
  const body = await c.req.json<{ email?: string }>();
  const email = body.email?.trim().toLowerCase() ?? "";
  if (!email) return c.json({ error: "invalid_input" }, 400);

  const row = await c.env.DB.prepare(
    `SELECT id, email_verified_at, deleted_at FROM users WHERE email = ?`,
  )
    .bind(email)
    .first<{ id: string; email_verified_at: string | null; deleted_at: string | null }>();

  // Avoid account enumeration; only active verified accounts get a mail
  if (!row || row.deleted_at || !row.email_verified_at) {
    return c.json({ ok: true });
  }

  const { token } = await issuePasswordResetToken(c.env.DB, row.id);
  const mailed = await sendPasswordResetEmail(c.env, email, token);
  if ("error" in mailed) {
    return c.json({ error: mailed.error }, 503);
  }

  const payload: Record<string, unknown> = { ok: true };
  if (c.env.EXPOSE_VERIFY_TOKEN === "1") {
    payload.reset_token = token;
  }
  return c.json(payload);
});

authRoutes.post("/reset-password", async (c) => {
  const body = await c.req.json<{ token?: string; new_password?: string }>();
  const token = body.token?.trim() ?? "";
  const next = body.new_password ?? "";
  if (!token || next.length < 8) return c.json({ error: "invalid_input" }, 400);

  const row = await c.env.DB.prepare(
    `SELECT token, user_id, expires_at FROM password_reset_tokens WHERE token = ?`,
  )
    .bind(token)
    .first<{ token: string; user_id: string; expires_at: string }>();

  if (!row || new Date(row.expires_at).getTime() < Date.now()) {
    if (row) {
      await c.env.DB.prepare(`DELETE FROM password_reset_tokens WHERE token = ?`)
        .bind(token)
        .run();
    }
    return c.json({ error: "invalid_token" }, 400);
  }

  const password_hash = await hashPassword(next, c.env.SESSION_SECRET);
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).bind(
      password_hash,
      row.user_id,
    ),
    c.env.DB.prepare(`DELETE FROM password_reset_tokens WHERE user_id = ?`).bind(row.user_id),
    c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(row.user_id),
  ]);

  return c.json({ ok: true });
});

authRoutes.post("/login", async (c) => {
  const body = await c.req.json<{ email?: string; password?: string }>();
  const email = body.email?.trim().toLowerCase();
  const password = body.password ?? "";
  if (!email || !password) return c.json({ error: "invalid_input" }, 400);

  const row = await c.env.DB.prepare(
    `SELECT id, email, name, is_admin, created_at, password_hash, email_verified_at, deleted_at
     FROM users WHERE email = ?`,
  )
    .bind(email)
    .first<
      User & {
        password_hash: string;
        is_admin: number | boolean;
        email_verified_at: string | null;
        deleted_at: string | null;
      }
    >();

  if (!row || !(await verifyPassword(password, row.password_hash, c.env.SESSION_SECRET))) {
    return c.json({ error: "invalid_credentials" }, 401);
  }

  if (row.deleted_at) {
    return c.json({ error: "invalid_credentials" }, 401);
  }

  if (!row.email_verified_at) {
    return c.json({ error: "email_unverified" }, 403);
  }

  await createSession(c, row.id);

  return c.json({
    user: publicUser({
      id: row.id,
      email: row.email,
      name: row.name,
      is_admin: asAdminFlag(row.is_admin),
      created_at: row.created_at,
    }),
  });
});

authRoutes.post("/logout", requireAuth, async (c) => {
  const cookie = c.req.header("Cookie") ?? "";
  const match = /lt_session=([^;]+)/.exec(cookie);
  if (match) {
    await c.env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(match[1]).run();
  }
  c.header("Set-Cookie", clearSessionCookie());
  return c.json({ ok: true });
});

authRoutes.get("/me", requireAuth, async (c) => {
  return c.json({ user: publicUser(c.get("user")) });
});

authRoutes.post("/password", requireAuth, async (c) => {
  const body = await c.req.json<{ current_password?: string; new_password?: string }>();
  const current = body.current_password ?? "";
  const next = body.new_password ?? "";
  if (!current || next.length < 8) return c.json({ error: "invalid_input" }, 400);

  const user = c.get("user");
  const row = await c.env.DB.prepare(`SELECT password_hash FROM users WHERE id = ?`)
    .bind(user.id)
    .first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(current, row.password_hash, c.env.SESSION_SECRET))) {
    return c.json({ error: "invalid_credentials" }, 401);
  }

  const password_hash = await hashPassword(next, c.env.SESSION_SECRET);
  await c.env.DB.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`)
    .bind(password_hash, user.id)
    .run();
  return c.json({ ok: true });
});
