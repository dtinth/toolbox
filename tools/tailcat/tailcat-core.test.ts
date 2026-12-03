import { describe, expect, it } from "vite-plus/test";
import {
  concatChunks,
  extractAddress,
  formatBytes,
  friendlyError,
  looksLikeText,
  receivedFileInfo,
} from "./tailcat-core.ts";

const enc = (s: string) => new TextEncoder().encode(s);

const ADDR =
  "tcpGFwWCBn2HTi28KnSB5KzTqgAeB5TtBYe9bGu1fNjTM8HYk-VmFrWCCnxmfjstGHDn4cy9rKriet9DeXrSTPz3DTKEs";

describe("extractAddress", () => {
  it("accepts a bare address", () => {
    expect(extractAddress(ADDR)).toBe(ADDR);
  });

  it("trims whitespace", () => {
    expect(extractAddress(`  ${ADDR}\n`)).toBe(ADDR);
  });

  it("finds the address in a pasted CLI line", () => {
    expect(extractAddress(`# 🐈 Server listening with new address: ${ADDR}`)).toBe(ADDR);
    expect(extractAddress(`tailcat ${ADDR}`)).toBe(ADDR);
  });

  it("returns null when there is none", () => {
    expect(extractAddress("")).toBeNull();
    expect(extractAddress("hello world")).toBeNull();
    expect(extractAddress("tc123")).toBeNull();
  });
});

describe("concatChunks", () => {
  it("joins chunks in order", () => {
    const out = concatChunks([new Uint8Array([1, 2]), new Uint8Array([]), new Uint8Array([3])]);
    expect([...out]).toStrictEqual([1, 2, 3]);
  });
});

describe("looksLikeText", () => {
  it("accepts plain and multi-byte text", () => {
    expect(looksLikeText(enc("hello\nworld"))).toBeTruthy();
    expect(looksLikeText(enc("สวัสดี 🦈"))).toBeTruthy();
  });

  it("rejects empty, binary and invalid UTF-8", () => {
    expect(looksLikeText(new Uint8Array())).toBeFalsy();
    expect(looksLikeText(new Uint8Array([0, 1, 2]))).toBeFalsy();
    expect(looksLikeText(new Uint8Array([255, 254, 65]))).toBeFalsy();
  });

  it("accepts long text cut inside a character by the slice", () => {
    const long = enc("ก".repeat(30_000));
    expect(long.length).toBeGreaterThan(64 * 1024);
    expect(looksLikeText(long)).toBeTruthy();
  });
});

describe("receivedFileInfo", () => {
  it("names text and binary differently", () => {
    expect(receivedFileInfo(new TextEncoder().encode("hi")).name).toBe("tailcat-received.txt");
    expect(receivedFileInfo(new Uint8Array([0, 255])).name).toBe("tailcat-received.bin");
  });
});

describe("formatBytes", () => {
  it("formats sizes", () => {
    expect(formatBytes(12)).toBe("12 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(200 * 1024 * 1024)).toBe("200 MB");
  });
});

describe("friendlyError", () => {
  it("explains connection failures", () => {
    expect(friendlyError(new Error("ping: context deadline exceeded"))).toMatch(/Could not reach/u);
  });

  it("passes other messages through", () => {
    expect(friendlyError(new Error("boom"))).toBe("boom");
    expect(friendlyError("odd")).toBe("odd");
  });
});
