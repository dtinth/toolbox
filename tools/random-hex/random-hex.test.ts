import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { randomHex } from "./random-hex.ts";

describe("randomHex", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("gives two lowercase hex characters per byte", () => {
    for (const size of [1, 8, 16, 32, 64]) {
      const hex = randomHex(size);
      expect(hex).toMatch(/^[0-9a-f]+$/u);
      expect(hex).toHaveLength(size * 2);
    }
  });

  it("gives a different result each time", () => {
    const results = Array.from({ length: 100 }, () => randomHex(16));
    expect(new Set(results).size).toBe(100);
  });

  // Decision: the result can be used as a secret, so it must come from the
  // cryptographic random source. See the comment in random-hex.ts.
  it("writes the cryptographic random bytes in order, and keeps leading zeros", () => {
    vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
      (array as unknown as Uint8Array).set([0, 1, 15, 16, 171, 255]);
      return array;
    });
    expect(randomHex(6)).toBe("00010f10abff");
  });
});
