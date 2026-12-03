import { describe, expect, it } from "vite-plus/test";
import { isValidMime, looksLikeText, sniffType, suggestName } from "./retype.ts";

const bytes = (...values: number[]) => new Uint8Array(values);
const text = (s: string) => new TextEncoder().encode(s);

describe("sniffType", () => {
  it("recognises magic numbers", () => {
    expect(sniffType(bytes(137, 80, 78, 71, 13, 10, 26, 10, 0))).toBe("image/png");
    expect(sniffType(bytes(255, 216, 255, 224))).toBe("image/jpeg");
    expect(sniffType(text("GIF89a...."))).toBe("image/gif");
    expect(sniffType(text("GIF87a...."))).toBe("image/gif");
    expect(sniffType(text("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffType(text("%PDF-1.7\n"))).toBe("application/pdf");
    expect(sniffType(bytes(80, 75, 3, 4, 0))).toBe("application/zip");
    expect(sniffType(bytes(31, 139, 8, 0))).toBe("application/gzip");
  });

  it("does not take RIFF without WEBP for WebP", () => {
    expect(sniffType(text("RIFF\0\0\0\0WAVEfmt "))).toBe("application/octet-stream");
  });

  it("detects text and JSON", () => {
    expect(sniffType(text("hello\tworld\r\nbye"))).toBe("text/plain");
    expect(sniffType(text("héllo ✓"))).toBe("text/plain");
    expect(sniffType(text('{"a": [1, 2]}'))).toBe("application/json");
    expect(sniffType(text("42"))).toBe("application/json");
    expect(sniffType(text("{not json"))).toBe("text/plain");
  });

  it("falls back to octet-stream", () => {
    expect(sniffType(bytes())).toBe("application/octet-stream");
    expect(sniffType(bytes(104, 0, 105))).toBe("application/octet-stream");
    expect(sniffType(bytes(195, 40))).toBe("application/octet-stream");
  });
});

describe("looksLikeText", () => {
  it("rejects control bytes and bad UTF-8", () => {
    expect(looksLikeText(text("a\tb\nc\r"))).toBeTruthy();
    expect(looksLikeText(bytes(97, 1))).toBeFalsy();
    expect(looksLikeText(bytes(97, 127))).toBeFalsy();
    expect(looksLikeText(bytes(255, 254))).toBeFalsy();
  });
});

describe("isValidMime", () => {
  it("accepts type/subtype", () => {
    expect(isValidMime("text/plain")).toBeTruthy();
    expect(isValidMime("image/svg+xml")).toBeTruthy();
    expect(isValidMime("text/plain; charset=utf-8")).toBeTruthy();
  });

  it("rejects anything else", () => {
    expect(isValidMime("")).toBeFalsy();
    expect(isValidMime("text")).toBeFalsy();
    expect(isValidMime("text/")).toBeFalsy();
    expect(isValidMime("/plain")).toBeFalsy();
    expect(isValidMime("a b/c")).toBeFalsy();
  });
});

describe("suggestName", () => {
  it("adds an extension when the name has none", () => {
    expect(suggestName("notes", "application/octet-stream", "text/plain")).toBe("notes.txt");
    expect(suggestName("", "", "text/plain")).toBe("blob.txt");
  });

  it("replaces the extension of the old type", () => {
    expect(suggestName("data.bin", "application/octet-stream", "application/json")).toBe(
      "data.json",
    );
    expect(suggestName("pic.jpeg", "image/jpeg", "image/png")).toBe("pic.png");
    expect(suggestName("a.b.txt", "text/plain", "application/json")).toBe("a.b.json");
  });

  it("keeps other extensions and unknown types", () => {
    expect(suggestName("report.docx", "application/octet-stream", "text/plain")).toBe(
      "report.docx",
    );
    expect(suggestName("notes", "text/plain", "text/x-unknown")).toBe("notes");
    expect(suggestName(".env", "application/octet-stream", "text/plain")).toBe(".env.txt");
  });
});
