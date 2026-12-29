export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
  is_premium?: boolean;
}

export interface TelegramChat {
  id: number;
  type: "private" | "group" | "supergroup" | "channel";
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}

export interface TelegramPhotoSize {
  file_id: string;
  file_unique_id: string;
  width: number;
  height: number;
}

export interface ForumTopicCreated {
  name: string;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  caption?: string;
  caption_entities?: unknown[];
  entities?: Array<{ type: string; offset: number; length: number }>;
  reply_to_message?: TelegramMessage;
  message_thread_id?: number;
  media_group_id?: string;
  forum_topic_created?: ForumTopicCreated;
  forum_topic_closed?: Record<string, never>;
  forum_topic_reopened?: Record<string, never>;
  photo?: TelegramPhotoSize[];
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  edited_message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface TelegramApiResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number; migrate_to_chat_id?: number };
}

export interface InlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

export interface ForumTopic {
  message_thread_id: number;
  name: string;
}

export interface UserProfilePhotos {
  total_count: number;
  photos: TelegramPhotoSize[][];
}

export interface CopiedMessageId {
  message_id: number;
}

export function userFullName(user: TelegramUser): string {
  return [user.first_name, user.last_name].filter(Boolean).join(" ");
}

export function captionHtml(message: TelegramMessage): string | null {
  return message.caption ?? null;
}
