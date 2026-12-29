import { DurableObject } from "cloudflare:workers";
import { buildContext } from "./media-group";
import { processBroadcastBatch } from "../jobs/broadcast";
import { TelegramError } from "../telegram/client";

/**
 * Walks the user table in small batches so /broadcast respects Telegram flood
 * limits and Workers subrequest caps. Cron only kicks this object so the alarm
 * and the minute trigger cannot send the same batch concurrently.
 */
export class BroadcastRunner extends DurableObject<Env> {
  async kick(): Promise<void> {
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm === null) {
      await this.ctx.storage.setAlarm(Date.now() + 50);
    }
  }

  override async alarm(): Promise<void> {
    const ctx = buildContext(this.env, { maxRetryWaitSeconds: 0 });
    try {
      const more = await processBroadcastBatch(ctx);
      if (more) {
        await this.ctx.storage.setAlarm(Date.now() + 1100);
      }
    } catch (error) {
      const delayMs =
        error instanceof TelegramError && error.retryAfter
          ? Math.max(error.retryAfter, 1) * 1000
          : 5000;
      ctx.logger.warning("Broadcast batch deferred", {
        error: error instanceof Error ? error.message : String(error),
        delayMs,
      });
      await this.ctx.storage.setAlarm(Date.now() + delayMs);
    }
  }
}
