import type { AppContext } from "../app";
import { parseCommand } from "../commands";
import type { TelegramUpdate } from "../telegram/types";
import { handleAdminCommand, handleStart } from "./admin-commands";
import { handleCallback } from "./callbacks";
import { forwardAdminToUser, forwardUserToAdmin } from "./forward";

export async function handleUpdate(
  ctx: AppContext,
  update: TelegramUpdate,
  options: { retryOfFailed?: boolean } = {},
): Promise<void> {
  if (update.callback_query) {
    await handleCallback(ctx, update.callback_query);
    return;
  }

  const message = update.message;
  if (!message?.from) {
    return;
  }

  const command = parseCommand(message.text);
  if (command?.targetBot) {
    const me = await ctx.telegram.getMe();
    if (me.username && command.targetBot.toLowerCase() !== me.username.toLowerCase()) {
      return;
    }
  }
  if (message.chat.type === "private") {
    if (command?.name === "start") {
      await handleStart(ctx, message, message.from);
      return;
    }
    if (command) {
      return;
    }
    await forwardUserToAdmin(ctx, message, message.from, options);
    return;
  }

  if (message.chat.id === ctx.config.adminGroupId) {
    if (command) {
      await handleAdminCommand(ctx, message, message.from, command.name, command.args);
      return;
    }
    await forwardAdminToUser(ctx, message, message.from);
  }
}
