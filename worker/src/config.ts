export interface AppConfig {
  botToken: string;
  webhookSecret: string;
  appName: string;
  welcomeMessage: string;
  adminGroupId: number;
  adminUserIds: number[];
  deleteTopicAsForeverBan: boolean;
  deleteUserMessagesOnClear: boolean;
  disableCaptcha: boolean;
  messageInterval: number;
  captchaCooldownSeconds: number;
  mediaGroupDelay: number;
  idleCloseHours: number;
  logLevel: string;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new ConfigError(`${name} 未填写`);
  }
  return value;
}

export function parseBool(value: string | undefined, defaultValue = false): boolean {
  if (value === undefined) {
    return defaultValue;
  }
  return ["1", "TRUE", "YES", "ON"].includes(value.trim().toUpperCase());
}

export function parseIntEnv(name: string, value: string | undefined, defaultValue: number): number {
  if (value === undefined || value === "") {
    return defaultValue;
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) {
    throw new ConfigError(`${name} 应该是数字`);
  }
  return parsed;
}

export function parseIntList(name: string, raw: string): number[] {
  try {
    return raw
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .map((part) => {
        const parsed = Number.parseInt(part, 10);
        if (!Number.isFinite(parsed)) {
          throw new Error("nan");
        }
        return parsed;
      });
  } catch {
    throw new ConfigError(`${name} 应该是以英文逗号分隔的数字`);
  }
}

export function validateBotToken(token: string): string {
  const trimmed = token.trim();
  if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(trimmed)) {
    const prefix = trimmed.includes(":") ? trimmed.split(":", 1)[0] : "unknown";
    throw new ConfigError(
      "BOT_TOKEN 格式不正确。请从 BotFather 复制完整 token，格式应为 " +
        "'<数字ID>:<密钥>'，中间只能有一个冒号。当前 token 前缀: " +
        prefix,
    );
  }
  return trimmed;
}

export function loadConfig(env: Env): AppConfig {
  const botToken = validateBotToken(required("BOT_TOKEN", env.BOT_TOKEN));
  const webhookSecret = required("WEBHOOK_SECRET", env.WEBHOOK_SECRET);
  const adminGroupId = parseIntEnv("ADMIN_GROUP_ID", env.ADMIN_GROUP_ID, 0);
  if (!adminGroupId) {
    throw new ConfigError("ADMIN_GROUP_ID 未填写");
  }
  return {
    botToken,
    webhookSecret,
    appName: env.APP_NAME || "interactive-bot",
    welcomeMessage: env.WELCOME_MESSAGE || "您好，请问有什么可以帮助您的吗？",
    adminGroupId,
    adminUserIds: parseIntList("ADMIN_USER_IDS", required("ADMIN_USER_IDS", env.ADMIN_USER_IDS)),
    deleteTopicAsForeverBan: parseBool(env.DELETE_TOPIC_AS_FOREVER_BAN, false),
    deleteUserMessagesOnClear: parseBool(env.DELETE_USER_MESSAGE_ON_CLEAR_CMD, false),
    disableCaptcha: parseBool(env.DISABLE_CAPTCHA, false),
    messageInterval: parseIntEnv("MESSAGE_INTERVAL", env.MESSAGE_INTERVAL, 5),
    captchaCooldownSeconds: parseIntEnv("CAPTCHA_COOLDOWN_SECONDS", env.CAPTCHA_COOLDOWN_SECONDS, 30),
    mediaGroupDelay: parseIntEnv("MEDIA_GROUP_DELAY", env.MEDIA_GROUP_DELAY, 3),
    idleCloseHours: parseIntEnv("IDLE_CLOSE_HOURS", env.IDLE_CLOSE_HOURS, 0),
    logLevel: env.LOG_LEVEL || "INFO",
  };
}

export function isAdmin(config: AppConfig, userId: number): boolean {
  return config.adminUserIds.includes(userId);
}
