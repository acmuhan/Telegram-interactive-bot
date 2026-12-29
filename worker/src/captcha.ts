export interface CaptchaState {
  type: "sort" | "arith" | "pick";
  prompt: string;
  options: string[];
  solution: string[];
  progress: string[];
  created_at: number;
  expires_at: number;
}

export interface RandomSource {
  random(): number;
  sample<T>(items: T[], count: number): T[];
  randint(min: number, max: number): number;
  choice<T>(items: T[]): T;
  shuffle<T>(items: T[]): T[];
}

export const defaultRandom: RandomSource = {
  random: () => cryptoRandom(),
  sample<T>(items: T[], count: number): T[] {
    return shuffleCopy(items).slice(0, count);
  },
  randint(min: number, max: number): number {
    return min + Math.floor(cryptoRandom() * (max - min + 1));
  },
  choice<T>(items: T[]): T {
    const item = items[Math.floor(cryptoRandom() * items.length)];
    if (item === undefined) {
      throw new Error("choice() on empty list");
    }
    return item;
  },
  shuffle<T>(items: T[]): T[] {
    return shuffleCopy(items);
  },
};

function cryptoRandom(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return (buf[0] ?? 0) / 2 ** 32;
}

function shuffleCopy<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(cryptoRandom() * (i + 1));
    const current = copy[i];
    const swap = copy[j];
    if (current === undefined || swap === undefined) {
      continue;
    }
    copy[i] = swap;
    copy[j] = current;
  }
  return copy;
}

export function captchaPenaltySeconds(failCount: number, cooldownSeconds: number): number {
  const base = Math.max(cooldownSeconds, 30);
  return Math.min(base * 2 ** Math.max(failCount - 1, 0), 15 * 60);
}

export function shuffledUnsorted(count: number, rng: RandomSource = defaultRandom): string[] {
  const digits = rng.sample([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], count);
  const ascending = [...digits].sort((a, b) => a - b);
  const descending = [...digits].sort((a, b) => b - a);
  let guard = 0;
  while (
    (digits.join(",") === ascending.join(",") || digits.join(",") === descending.join(",")) &&
    guard < 20
  ) {
    const reshuffled = rng.shuffle(digits);
    digits.splice(0, digits.length, ...reshuffled);
    guard += 1;
  }
  return digits.map(String);
}

function newSortCaptcha(rng: RandomSource): Omit<CaptchaState, "progress" | "created_at" | "expires_at"> {
  const options = shuffledUnsorted(5, rng);
  return {
    type: "sort",
    prompt: "请按照<b>从小到大</b>的顺序依次点击下方数字。",
    options,
    solution: [...options].sort(),
  };
}

function newArithCaptcha(rng: RandomSource): Omit<CaptchaState, "progress" | "created_at" | "expires_at"> {
  let a = rng.randint(2, 19);
  let b = rng.randint(2, 19);
  let answer: number;
  let prompt: string;
  if (rng.random() < 0.5) {
    answer = a + b;
    prompt = `请计算并点击正确答案：<b>${a} + ${b} = ?</b>`;
  } else {
    if (a < b) {
      [a, b] = [b, a];
    }
    answer = a - b;
    prompt = `请计算并点击正确答案：<b>${a} - ${b} = ?</b>`;
  }
  const options = new Set<number>([answer]);
  while (options.size < 4) {
    const candidate = answer + rng.randint(-5, 5);
    if (candidate >= 0) {
      options.add(candidate);
    }
  }
  return {
    type: "arith",
    prompt,
    options: rng.shuffle([...options]).map(String),
    solution: [String(answer)],
  };
}

function newPickCaptcha(rng: RandomSource): Omit<CaptchaState, "progress" | "created_at" | "expires_at"> {
  const options = rng.sample([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 6).map(String);
  const target = rng.choice(options);
  return {
    type: "pick",
    prompt: `请点击数字 <b>${target}</b>。`,
    options,
    solution: [target],
  };
}

export function newCaptcha(nowSeconds: number, rng: RandomSource = defaultRandom): CaptchaState {
  const factories = [newSortCaptcha, newArithCaptcha, newPickCaptcha];
  const factory = rng.choice(factories);
  const state = factory(rng);
  return {
    ...state,
    progress: [],
    created_at: nowSeconds,
    expires_at: nowSeconds + 120,
  };
}

export function parseCaptchaState(raw: string | null): CaptchaState | null {
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as CaptchaState;
  } catch {
    return null;
  }
}
