export type LogLevel = "DEBUG" | "INFO" | "WARNING" | "ERROR";

const LEVEL_ORDER: Record<LogLevel, number> = {
  DEBUG: 10,
  INFO: 20,
  WARNING: 30,
  ERROR: 40,
};

function normalizeLevel(raw: string | undefined): LogLevel {
  const value = (raw ?? "INFO").toUpperCase();
  if (value === "DEBUG" || value === "INFO" || value === "WARNING" || value === "ERROR") {
    return value;
  }
  if (value === "WARN") {
    return "WARNING";
  }
  return "INFO";
}

export class Logger {
  constructor(private readonly minLevel: LogLevel) {}

  debug(message: string, extra?: Record<string, unknown>): void {
    this.write("DEBUG", message, extra);
  }

  info(message: string, extra?: Record<string, unknown>): void {
    this.write("INFO", message, extra);
  }

  warning(message: string, extra?: Record<string, unknown>): void {
    this.write("WARNING", message, extra);
  }

  error(message: string, extra?: Record<string, unknown>): void {
    this.write("ERROR", message, extra);
  }

  private write(level: LogLevel, message: string, extra?: Record<string, unknown>): void {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[this.minLevel]) {
      return;
    }
    const payload = {
      level,
      message,
      ...extra,
    };
    const line = JSON.stringify(payload);
    if (level === "ERROR") {
      console.error(line);
    } else if (level === "WARNING") {
      console.warn(line);
    } else {
      console.log(line);
    }
  }
}

export function createLogger(level: string | undefined): Logger {
  return new Logger(normalizeLevel(level));
}
