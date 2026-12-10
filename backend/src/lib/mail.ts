import { EmailMessage } from "cloudflare:email";
import type { Env } from "../env";
import { newId } from "./crypto";

export const DEFAULT_MAIL_FROM = "hitl@didim.app";

export function mailFrom(env: Pick<Env, "HITL_MAIL_FROM">, override?: string): string {
  const fromOverride = override?.trim();
  if (fromOverride) return fromOverride;
  return env.HITL_MAIL_FROM?.trim() || DEFAULT_MAIL_FROM;
}

export function publicAppUrl(env: Pick<Env, "PUBLIC_APP_URL">): string {
  return (env.PUBLIC_APP_URL?.trim() || "http://127.0.0.1:8787").replace(/\/$/, "");
}

export async function sendPlainEmail(
  env: Pick<Env, "HITL_EMAIL" | "HITL_MAIL_FROM">,
  opts: { to: string; subject: string; text: string; from?: string },
): Promise<{ messageId: string } | { error: "email_binding_unavailable" }> {
  if (!env.HITL_EMAIL || typeof env.HITL_EMAIL.send !== "function") {
    return { error: "email_binding_unavailable" };
  }

  const fromRaw = mailFrom(env, opts.from);
  const domain = fromRaw.split("@")[1] || "didim.app";
  const msgId = `<${newId()}@${domain}>`;
  const raw = [
    `From: ${fromRaw}`,
    `To: ${opts.to}`,
    `Subject: ${opts.subject}`,
    `Message-ID: ${msgId}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "",
    opts.text,
  ].join("\r\n");

  const result = await env.HITL_EMAIL.send(new EmailMessage(fromRaw, opts.to, raw));
  return { messageId: result?.messageId ?? msgId };
}
