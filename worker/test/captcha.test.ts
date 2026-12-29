import { describe, expect, it } from "vitest";
import {
  captchaPenaltySeconds,
  newCaptcha,
  shuffledUnsorted,
  type RandomSource,
} from "../src/captcha";

function seqRandom(values: number[]): RandomSource {
  let index = 0;
  const next = () => {
    const value = values[index % values.length] ?? 0;
    index += 1;
    return value;
  };
  return {
    random: next,
    sample: (items, count) => items.slice(0, count),
    randint: (min) => min,
    choice: (items) => {
      const item = items[0];
      if (item === undefined) {
        throw new Error("empty");
      }
      return item;
    },
    shuffle: (items) => [...items],
  };
}

describe("captcha", () => {
  it("computes exponential backoff capped at 15 minutes", () => {
    expect(captchaPenaltySeconds(1, 30)).toBe(30);
    expect(captchaPenaltySeconds(2, 30)).toBe(60);
    expect(captchaPenaltySeconds(3, 30)).toBe(120);
    expect(captchaPenaltySeconds(20, 30)).toBe(15 * 60);
    expect(captchaPenaltySeconds(1, 10)).toBe(30);
  });

  it("never returns an already sorted digit list", () => {
    for (let i = 0; i < 30; i += 1) {
      const digits = shuffledUnsorted(5);
      const ascending = [...digits].sort();
      const descending = [...digits].sort().reverse();
      expect(digits.join(",")).not.toBe(ascending.join(","));
      expect(digits.join(",")).not.toBe(descending.join(","));
    }
  });

  it("builds a challenge that expires after 120 seconds", () => {
    const state = newCaptcha(1_000, seqRandom([0.1]));
    expect(state.expires_at).toBe(1_120);
    expect(state.progress).toEqual([]);
    expect(state.solution.length).toBeGreaterThan(0);
  });
});
