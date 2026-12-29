import { DurableObject } from "cloudflare:workers";
import type { AppContext } from "../app";
import { loadConfig } from "../config";
import { Repo } from "../db/repo";
import { relayMediaGroup } from "../jobs/media-group";
import { createLogger } from "../log";
import { TelegramClient } from "../telegram/client";

interface MediaGroupSchedule {
  name: string;
  fromChatId: number;
  targetId: number;
  mediaGroupId: string;
  direction: string;
  delayMs: number;
}

/**
 * Debounces a Telegram album. Cron Triggers cannot fire faster than once a
 * minute, so each album gets its own Durable Object alarm matching MEDIA_GROUP_DELAY.
 */
export class MediaGroupRelay extends DurableObject<Env> {
  async schedule(job: MediaGroupSchedule): Promise<void> {
    await this.ctx.storage.put("job", job);
    const existing = await this.ctx.storage.getAlarm();
    if (existing === null) {
      await this.ctx.storage.setAlarm(Date.now() + job.delayMs);
    }
  }

  override async alarm(): Promise<void> {
    const job = await this.ctx.storage.get<MediaGroupSchedule>("job");
    if (!job) {
      return;
    }
    const ctx = buildContext(this.env);
    await relayMediaGroup(ctx, job.fromChatId, job.targetId, job.mediaGroupId, job.direction);
    await ctx.repo.deletePendingMediaGroup(job.name);
    await this.ctx.storage.delete("job");
  }
}

export function buildContext(env: Env): AppContext {
  const config = loadConfig(env);
  const logger = createLogger(config.logLevel);
  return {
    env,
    config,
    logger,
    repo: new Repo(env.DB, config.adminGroupId),
    telegram: new TelegramClient(config.botToken, logger),
  };
}
