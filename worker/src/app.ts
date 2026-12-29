import type { AppConfig } from "./config";
import type { Repo } from "./db/repo";
import type { Logger } from "./log";
import type { TelegramClient } from "./telegram/client";

export interface AppContext {
  env: Env;
  config: AppConfig;
  repo: Repo;
  telegram: TelegramClient;
  logger: Logger;
}
