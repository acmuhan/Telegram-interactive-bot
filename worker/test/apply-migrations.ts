import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

interface TestEnv extends Env {
  TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1];
}

export async function applyMigrations(): Promise<void> {
  const testEnv = env as TestEnv;
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
}
