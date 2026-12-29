import { loadConfig } from "./config";
import { secretsEqual } from "./crypto";
import { BroadcastRunner } from "./durable/broadcast";
import { MediaGroupRelay, buildContext } from "./durable/media-group";
import { UserGate } from "./durable/user-gate";
import { handleUpdate } from "./handlers/router";
import { continueClearJobs } from "./jobs/clear";
import { closeIdleTopics, flushDueMediaGroups } from "./jobs/idle-close";
import { createLogger } from "./log";
import { TelegramError } from "./telegram/client";
import type { TelegramUpdate } from "./telegram/types";
import { ADMIN_COMMANDS, PRIVATE_COMMANDS } from "./texts";

export { BroadcastRunner, MediaGroupRelay, UserGate };

const WEBHOOK_PATH = "/telegram";

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return Response.json({ ok: true, service: "telegram-interactive-bot" });
    }
    if (request.method !== "POST" || url.pathname !== WEBHOOK_PATH) {
      return new Response("Not found", { status: 404 });
    }

    let config;
    try {
      config = loadConfig(env);
    } catch (error) {
      const logger = createLogger(env.LOG_LEVEL);
      logger.error("Invalid worker config", {
        error: error instanceof Error ? error.message : String(error),
      });
      return new Response("misconfigured", { status: 500 });
    }

    const provided = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
    if (!(await secretsEqual(provided, config.webhookSecret))) {
      return new Response("Unauthorized", { status: 401 });
    }

    const app = buildContext(env, { maxRetryWaitSeconds: 2 });
    let update: TelegramUpdate;
    try {
      update = (await request.json()) as TelegramUpdate;
    } catch {
      return new Response("Bad request", { status: 400 });
    }
    if (typeof update.update_id !== "number") {
      return new Response("Bad request", { status: 400 });
    }

    const claim = await app.repo.claimUpdate(update.update_id);
    if (claim.result === "duplicate") {
      return new Response("OK");
    }
    if (claim.result !== "claimed") {
      return new Response("Retry later", { status: 503 });
    }

    try {
      await handleUpdate(app, update, {
        retryOfFailed: claim.result === "claimed" && claim.retryOfFailed,
      });
      await app.repo.completeUpdate(update.update_id, claim.token);
    } catch (error) {
      await app.repo.failUpdate(update.update_id, claim.token);
      app.logger.error("Exception while handling update", {
        updateId: update.update_id,
        error: error instanceof Error ? error.message : String(error),
      });
      const status = error instanceof TelegramError && error.isRetryable ? 503 : 500;
      return new Response("Error", { status });
    }
    return new Response("OK");
  },

  async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    const app = buildContext(env, { maxRetryWaitSeconds: 2 });
    if (controller.cron === "* * * * *") {
      // One heavy job per minute so a single free-plan invocation stays under
      // the 50-subrequest cap.
      const slot = new Date(controller.scheduledTime).getUTCMinutes() % 4;
      if (slot === 0) {
        await runCronJob(app, controller.cron, "media-groups", () => flushDueMediaGroups(app));
      } else if (slot === 1) {
        await runCronJob(app, controller.cron, "broadcast", async () => {
          if (await app.repo.getPendingBroadcast()) {
            await env.BROADCAST.getByName("broadcast").kick();
          }
        });
      } else if (slot === 2) {
        await runCronJob(app, controller.cron, "clear", () => continueClearJobs(app));
      } else {
        await runCronJob(app, controller.cron, "idle-close", async () => {
          if ((await app.repo.getMaintenanceFlag("idle_close_continue")) === "1") {
            await closeIdleTopics(buildContext(env, { maxRetryWaitSeconds: 0 }));
          }
        });
      }
    }
    if (controller.cron === "0 * * * *") {
      await runCronJob(app, controller.cron, "idle-close", () =>
        closeIdleTopics(buildContext(env, { maxRetryWaitSeconds: 0 })),
      );
      await runCronJob(app, controller.cron, "cleanup", async () => {
        const cutoff = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
        await app.repo.cleanupProcessedUpdates(cutoff);
      });
    }
  },
} satisfies ExportedHandler<Env>;

async function runCronJob(
  app: { logger: { error(message: string, extra?: Record<string, unknown>): void } },
  cron: string,
  job: string,
  work: () => Promise<void>,
): Promise<void> {
  try {
    await work();
  } catch (error) {
    app.logger.error("Scheduled job failed", {
      cron,
      job,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function registerBotCommands(env: Env): Promise<void> {
  const app = buildContext(env);
  await app.telegram.setMyCommands(PRIVATE_COMMANDS, { type: "default" });
  await app.telegram.setMyCommands(PRIVATE_COMMANDS, { type: "all_private_chats" });
  await app.telegram.setMyCommands(ADMIN_COMMANDS, {
    type: "chat",
    chat_id: app.config.adminGroupId,
  });
  await app.telegram.setChatMenuButton();
}
