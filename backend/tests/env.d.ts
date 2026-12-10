/// <reference types="@cloudflare/workers-types" />
/// <reference types="vite/client" />

declare module "cloudflare:test" {
  interface ProvidedEnv {
    DB: D1Database;
    FILES: R2Bucket;
    ASSETS: Fetcher;
    HITL_EMAIL?: SendEmail;
    HITL_MAIL_FROM?: string;
    PUBLIC_APP_URL?: string;
    EXPOSE_VERIFY_TOKEN?: string;
    SESSION_SECRET: string;
    ADMIN_EMAIL?: string;
    ADMIN_PASSWORD?: string;
    ADMIN_NAME?: string;
    TEST_MIGRATIONS: D1Migration[];
  }
}
