export interface ParsedCommand {
  name: string;
  args: string[];
}

export function parseCommand(text: string | undefined): ParsedCommand | null {
  if (!text || !text.startsWith("/")) {
    return null;
  }
  const [head, ...rest] = text.trim().split(/\s+/);
  if (!head) {
    return null;
  }
  const name = head.slice(1).split("@")[0]?.toLowerCase() ?? "";
  if (!name) {
    return null;
  }
  return { name, args: rest };
}

export function chunked<T>(values: T[], size = 100): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < values.length; i += size) {
    chunks.push(values.slice(i, i + size));
  }
  return chunks;
}

export function parsePositiveInt(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) {
    return null;
  }
  return Number.parseInt(value, 10);
}
