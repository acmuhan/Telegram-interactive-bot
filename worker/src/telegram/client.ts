import type { Logger } from "../log";
import type {
  CopiedMessageId,
  ForumTopic,
  InlineKeyboardMarkup,
  TelegramApiResponse,
  TelegramChat,
  TelegramMessage,
  TelegramUser,
  UserProfilePhotos,
} from "./types";

export class TelegramError extends Error {
  constructor(
    message: string,
    readonly errorCode?: number,
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "TelegramError";
  }

  get isBadRequest(): boolean {
    return this.errorCode === 400;
  }

  get isForbidden(): boolean {
    return this.errorCode === 403;
  }

  get isRetryable(): boolean {
    return this.errorCode === 429 || (this.errorCode !== undefined && this.errorCode >= 500);
  }
}

export interface SendMessageOptions {
  parse_mode?: "HTML";
  reply_markup?: InlineKeyboardMarkup;
  message_thread_id?: number;
  reply_to_message_id?: number;
}

export class TelegramClient {
  constructor(
    private readonly token: string,
    private readonly logger: Logger,
    private readonly maxRetryWaitSeconds?: number,
  ) {}

  async call<T>(method: string, payload: Record<string, unknown> = {}): Promise<T> {
    const url = `https://api.telegram.org/bot${this.token}/${method}`;
    let attempt = 0;
    while (true) {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await response.json()) as TelegramApiResponse<T>;
      if (body.ok && body.result !== undefined) {
        return body.result;
      }
      const retryAfter = body.parameters?.retry_after;
      if (body.error_code === 429 && retryAfter && attempt < 2) {
        if (
          this.maxRetryWaitSeconds !== undefined &&
          (this.maxRetryWaitSeconds <= 0 || retryAfter > this.maxRetryWaitSeconds)
        ) {
          throw new TelegramError(
            body.description ?? `Telegram ${method} rate limited`,
            body.error_code,
            retryAfter,
          );
        }
        attempt += 1;
        this.logger.warning("Telegram rate limited", { method, retryAfter });
        await sleep(retryAfter * 1000);
        continue;
      }
      throw new TelegramError(body.description ?? `Telegram ${method} failed`, body.error_code, retryAfter);
    }
  }

  sendMessage(chatId: number, text: string, options: SendMessageOptions = {}): Promise<TelegramMessage> {
    return this.call<TelegramMessage>("sendMessage", { chat_id: chatId, text, ...options });
  }

  sendPhoto(
    chatId: number,
    photo: string,
    options: SendMessageOptions & { caption?: string } = {},
  ): Promise<TelegramMessage> {
    return this.call<TelegramMessage>("sendPhoto", { chat_id: chatId, photo, ...options });
  }

  sendContact(
    chatId: number,
    phoneNumber: string,
    firstName: string,
    options: SendMessageOptions & { last_name?: string } = {},
  ): Promise<TelegramMessage> {
    return this.call<TelegramMessage>("sendContact", {
      chat_id: chatId,
      phone_number: phoneNumber,
      first_name: firstName,
      ...options,
    });
  }

  copyMessage(params: {
    chat_id: number;
    from_chat_id: number;
    message_id: number;
    message_thread_id?: number;
    reply_to_message_id?: number;
  }): Promise<CopiedMessageId> {
    return this.call<CopiedMessageId>("copyMessage", params);
  }

  copyMessages(params: {
    chat_id: number;
    from_chat_id: number;
    message_ids: number[];
    message_thread_id?: number;
  }): Promise<CopiedMessageId[]> {
    return this.call<CopiedMessageId[]>("copyMessages", params);
  }

  editMessageText(
    chatId: number,
    messageId: number,
    text: string,
    options: { parse_mode?: "HTML"; reply_markup?: InlineKeyboardMarkup } = {},
  ): Promise<TelegramMessage | true> {
    return this.call<TelegramMessage | true>("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      ...options,
    });
  }

  answerCallbackQuery(callbackQueryId: string, text?: string, showAlert = false): Promise<true> {
    return this.call<true>("answerCallbackQuery", {
      callback_query_id: callbackQueryId,
      text,
      show_alert: showAlert,
    });
  }

  getMe(): Promise<TelegramUser> {
    return this.call<TelegramUser>("getMe");
  }

  getChat(chatId: number): Promise<TelegramChat> {
    return this.call<TelegramChat>("getChat", { chat_id: chatId });
  }

  getUserProfilePhotos(userId: number): Promise<UserProfilePhotos> {
    return this.call<UserProfilePhotos>("getUserProfilePhotos", { user_id: userId, limit: 1 });
  }

  createForumTopic(chatId: number, name: string): Promise<ForumTopic> {
    return this.call<ForumTopic>("createForumTopic", { chat_id: chatId, name });
  }

  closeForumTopic(chatId: number, messageThreadId: number): Promise<true> {
    return this.call<true>("closeForumTopic", { chat_id: chatId, message_thread_id: messageThreadId });
  }

  reopenForumTopic(chatId: number, messageThreadId: number): Promise<true> {
    return this.call<true>("reopenForumTopic", { chat_id: chatId, message_thread_id: messageThreadId });
  }

  deleteForumTopic(chatId: number, messageThreadId: number): Promise<true> {
    return this.call<true>("deleteForumTopic", { chat_id: chatId, message_thread_id: messageThreadId });
  }

  deleteMessages(chatId: number, messageIds: number[]): Promise<true> {
    return this.call<true>("deleteMessages", { chat_id: chatId, message_ids: messageIds });
  }

  setMyCommands(
    commands: Array<{ command: string; description: string }>,
    scope?: Record<string, unknown>,
  ): Promise<true> {
    return this.call<true>("setMyCommands", { commands, scope });
  }

  setChatMenuButton(): Promise<true> {
    return this.call<true>("setChatMenuButton", { menu_button: { type: "commands" } });
  }

  setWebhook(url: string, secretToken: string): Promise<true> {
    return this.call<true>("setWebhook", {
      url,
      secret_token: secretToken,
      allowed_updates: ["message", "callback_query"],
      drop_pending_updates: false,
    });
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function safeEditText(
  client: TelegramClient,
  chatId: number,
  messageId: number,
  text: string,
  options: { parse_mode?: "HTML"; reply_markup?: InlineKeyboardMarkup } = {},
  replyFallback?: () => Promise<void>,
): Promise<void> {
  try {
    await client.editMessageText(chatId, messageId, text, options);
  } catch (error) {
    if (!(error instanceof TelegramError)) {
      throw error;
    }
    const description = error.message.toLowerCase();
    if (description.includes("not modified")) {
      return;
    }
    if (description.includes("there is no text in the message") && replyFallback) {
      await replyFallback();
      return;
    }
    throw error;
  }
}
