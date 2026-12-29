import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          BOT_TOKEN: "123456789:test-token-value-not-real",
          WEBHOOK_SECRET: "test-webhook-secret",
          TEST_MIGRATIONS: migrations,
        },
      },
    }),
  ],
});
