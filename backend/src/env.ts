export type Env = {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  HITL_EMAIL?: SendEmail;
  HITL_MAIL_FROM?: string;
  PUBLIC_APP_URL?: string;
  /** When "1", register/resend JSON includes verification_token (local/e2e only). */
  EXPOSE_VERIFY_TOKEN?: string;
  SESSION_SECRET: string;
  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD?: string;
  ADMIN_NAME?: string;
  /**
   * Shared sessions-bot password (same value as gateway/agent PERSONA_PASSWORD).
   * Create agent uses this when D1 `platform_settings.agent_bot_password` is unset.
   * After Admin rotate, copy the shown password here and into gateway Secret.
   */
  PERSONA_PASSWORD?: string;
};

export type User = {
  id: string;
  email: string;
  name: string;
  is_admin: boolean;
  created_at: string;
};

export type MemberRole = "owner" | "member";

export type TicketType = "task" | "milestone";
export type TicketPriority = "low" | "medium" | "high" | "urgent";

export const TICKET_PRIORITIES: TicketPriority[] = [
  "low",
  "medium",
  "high",
  "urgent",
];

export type AppVariables = {
  user: User;
};
