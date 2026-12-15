import path from "node:path";
import {
  defineWorkersConfig,
  readD1Migrations,
} from "@cloudflare/vitest-pool-workers/config";

export default defineWorkersConfig(async () => {
  const migrations = await readD1Migrations(
    path.join(__dirname, "backend/migrations"),
  );

  return {
    test: {
      include: ["backend/tests/**/*.test.ts"],
      setupFiles: ["./backend/tests/apply-migrations.ts"],
      poolOptions: {
          workers: {
            wrangler: { configPath: "./wrangler.jsonc" },
            isolatedStorage: false,
            miniflare: {
              bindings: {
                SESSION_SECRET: "test-session-secret-do-not-use-in-prod",
                EXPOSE_VERIFY_TOKEN: "1",
                PUBLIC_APP_URL: "http://127.0.0.1:8787",
                PERSONA_PASSWORD: "password123",
                TEST_MIGRATIONS: migrations,
              },
            },
          },
        },
    },
  };
});
