import { DurableObject } from "cloudflare:workers";
import { loadConfig } from "../config";
import { Repo } from "../db/repo";
import { escapeHtml, mentionHtml } from "../html";
import { createLogger } from "../log";
import { contactCardMarkup } from "../markup";
import { TelegramClient } from "../telegram/client";
import type { TelegramUser } from "../telegram/types";
import { userFullName } from "../telegram/types";

/**
 * One Durable Object per Telegram user. Serializes forum-topic creation so two
 * concurrent first messages cannot open duplicate topics (the Python bot used
 * an in-process asyncio.Lock for the same reason).
 */
export class UserGate extends DurableObject<Env> {
  private pending: Promise<number> | null = null;

  ensureTopic(user: TelegramUser): Promise<number> {
    this.pending ??= this.ensureTopicOnce(user).finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async ensureTopicOnce(user: TelegramUser): Promise<number> {
    const config = loadConfig(this.env);
    const logger = createLogger(config.logLevel);
    const repo = new Repo(this.env.DB, config.adminGroupId);
    const telegram = new TelegramClient(config.botToken, logger, 2);

    const existing = await repo.getUserById(user.id);
    if (existing?.message_thread_id) {
      return existing.message_thread_id;
    }

    const topic = await telegram.createForumTopic(
      config.adminGroupId,
      `${userFullName(user)}|${user.id}`.slice(0, 128),
    );
    const threadId = topic.message_thread_id;
    await repo.setUserTopic(user.id, threadId);
    await repo.setThreadStatus(threadId, "opened");

    await telegram.sendMessage(
      config.adminGroupId,
      `用户 ${mentionHtml(user.id, userFullName(user))} 已通过验证并开始新的会话。`,
      { message_thread_id: threadId, parse_mode: "HTML" },
    );
    await sendContactCard(telegram, repo, config.adminGroupId, threadId, user);
    return threadId;
  }
}

async function sendContactCard(
  telegram: TelegramClient,
  _repo: Repo,
  chatId: number,
  threadId: number,
  user: TelegramUser,
): Promise<void> {
  const markup = contactCardMarkup({
    id: user.id,
    username: user.username,
    is_premium: Boolean(user.is_premium),
  });
  const photos = await telegram.getUserProfilePhotos(user.id);
  const caption =
    `👤 ${mentionHtml(user.id, user.first_name)}\n\n📱 ${user.id}\n\n🔗 @${
      user.username ? escapeHtml(user.username) : "无"
    }`;
  const firstPhoto = photos.photos[0]?.at(-1);
  if (photos.total_count > 0 && firstPhoto) {
    await telegram.sendPhoto(chatId, firstPhoto.file_id, {
      caption,
      message_thread_id: threadId,
      reply_markup: markup,
      parse_mode: "HTML",
    });
    return;
  }
  await telegram.sendContact(chatId, "00000000000", user.first_name, {
    last_name: user.last_name ?? "",
    message_thread_id: threadId,
    reply_markup: markup,
  });
}
