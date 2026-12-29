import { DurableObject } from "cloudflare:workers";
import { buildContext } from "./media-group";
import { processBroadcastBatch } from "../jobs/broadcast";

/**
 * Walks the user table in small batches so /broadcast respects Telegram flood
 * limits and Workers subrequest caps. The Python bot ran the whole fan-out in
 * one job-queue callback.
 */
export class BroadcastRunner extends DurableObject<Env> {
  async kick(): Promise<void> {
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm === null) {
      await this.ctx.storage.setAlarm(Date.now() + 50);
    }
  }

  override async alarm(): Promise<void> {
    const ctx = buildContext(this.env);
    const more = await processBroadcastBatch(ctx);
    if (more) {
      await this.ctx.storage.setAlarm(Date.now() + 1100);
    }
  }
}
