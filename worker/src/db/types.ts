export interface UserRow {
  id: number;
  user_id: number;
  first_name: string | null;
  last_name: string | null;
  username: string | null;
  is_premium: number;
  updated_at: string | null;
  first_seen_at: string | null;
  last_message_at: string | null;
  message_thread_id: number;
  is_banned: number;
  banned_at: string | null;
  banned_by: number | null;
  ban_reason: string | null;
  admin_note: string | null;
}

export interface MessageMapRow {
  id: number;
  user_chat_message_id: number;
  group_chat_message_id: number;
  user_id: number;
  created_at: string | null;
}

export interface MediaGroupRow {
  id: number;
  chat_id: number;
  message_id: number;
  media_group_id: string;
  caption_html: string | null;
  created_at: string | null;
}

export interface UserRuntimeRow {
  user_id: number;
  is_human: number;
  last_message_time: number | null;
  captcha_fail_count: number;
  captcha_block_until: number | null;
  captcha_state: string | null;
  captcha_verified_at: number | null;
  last_captcha_time: number | null;
}

export interface BroadcastJobRow {
  id: number;
  from_chat_id: number;
  message_id: number;
  cursor_user_id: number;
  success_count: number;
  failed_count: number;
  status: string;
  created_at: string;
}

export interface PendingMediaGroupRow {
  name: string;
  from_chat_id: number;
  target_id: number;
  media_group_id: string;
  direction: string;
  due_at: number;
  attempts?: number;
}

export function isBanned(user: UserRow): boolean {
  return user.is_banned === 1;
}

export function isPremium(user: UserRow): boolean {
  return user.is_premium === 1;
}
