import { describe, expect, it } from "vite-plus/test";
import { decodeBase64, decodedName, encodeBase64, encodedName, textOf } from "./base64.ts";

const utf8 = (s: string) => new TextEncoder().encode(s);
const everyByte = Uint8Array.from({ length: 256 }, (_, i) => i);

describe("encodeBase64", () => {
  it("matches the RFC 4648 examples", () => {
    const examples = {
      "": "",
      f: "Zg==",
      fo: "Zm8=",
      foo: "Zm9v",
      foob: "Zm9vYg==",
      fooba: "Zm9vYmE=",
      foobar: "Zm9vYmFy",
    };
    for (const [plain, encoded] of Object.entries(examples)) {
      expect(encodeBase64(utf8(plain))).toBe(encoded);
      expect(decodeBase64(encoded)).toStrictEqual(utf8(plain));
    }
  });

  it("encodes text as UTF-8", () => {
    expect(encodeBase64(utf8("สวัสดี 🎹"))).toBe("4Liq4Lin4Lix4Liq4LiU4Li1IPCfjrk=");
  });

  it("keeps CRLF, a missing last line break and every byte value", () => {
    for (const bytes of [utf8("a\r\nb\nc\r"), utf8("no line break"), everyByte]) {
      expect(decodeBase64(encodeBase64(bytes))).toStrictEqual(bytes);
    }
  });

  it("gives one valid line for sizes around the chunk edge", () => {
    for (const size of [24_575, 24_576, 24_577, 100_000]) {
      const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 31) % 256);
      const encoded = encodeBase64(bytes);
      expect(encoded).toMatch(/^[A-Za-z0-9+/]+={0,2}$/u);
      expect(encoded).toHaveLength(Math.ceil(size / 3) * 4);
      expect(decodeBase64(encoded)).toStrictEqual(bytes);
    }
  });
});

describe("decodeBase64", () => {
  it("ignores line breaks and spaces", () => {
    expect(decodeBase64(" Zm9v\r\nYm\tFy\n")).toStrictEqual(utf8("foobar"));
  });

  it("takes URL-safe letters and missing padding", () => {
    expect(decodeBase64("-_-_")).toStrictEqual(decodeBase64("+/+/"));
    expect(decodeBase64("Zm8")).toStrictEqual(utf8("fo"));
  });

  it("says what is wrong without repeating the input", () => {
    expect(() => decodeBase64("secret!")).toThrow(/^This is not base64: [^!]*$/u);
    expect(() => decodeBase64("Zg==Zg==")).toThrow("not base64");
    expect(() => decodeBase64("Zm9vY")).toThrow("not complete");
    expect(() => decodeBase64("Zm8==")).toThrow("not complete");
  });
});

describe("textOf", () => {
  it("returns text unchanged, with its line endings and byte order mark", () => {
    expect(textOf(utf8("a\r\nb\tไทย"))).toBe("a\r\nb\tไทย");
    expect(textOf(utf8("\u{FEFF}hi"))).toBe("\u{FEFF}hi");
  });

  it("returns null for bytes that are not text", () => {
    expect(textOf(everyByte)).toBeNull();
    expect(textOf(Uint8Array.of(255, 254))).toBeNull();
  });
});

describe("names", () => {
  it("adds and removes the extension", () => {
    expect(encodedName("key.pem")).toBe("key.pem.b64");
    expect(encodedName("")).toBe("text.b64");
    expect(decodedName("key.pem.b64", true)).toBe("key.pem");
    expect(decodedName("photo.png.BASE64", false)).toBe("photo.png");
  });

  it("makes up a name when there is none to restore", () => {
    expect(decodedName("", true)).toBe("decoded.txt");
    expect(decodedName("notes.txt", false)).toBe("decoded.bin");
    expect(decodedName(".b64", false)).toBe("decoded.bin");
  });
});
