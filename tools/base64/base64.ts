// Pure helpers for the Base64 tool. They work on bytes, never on strings of
// characters, so any file and any language survives unchanged.

// `String.fromCodePoint` takes its input as arguments, and browsers limit how
// many. A multiple of 3 means that no chunk but the last one ends in padding.
const CHUNK = 3 * 8192;

/** Encode bytes as standard base64 (RFC 4648) on one line, with padding. */
export function encodeBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(btoa(String.fromCodePoint(...bytes.subarray(i, i + CHUNK))));
  }
  return parts.join("");
}

/**
 * Decode base64. Spaces and line breaks are ignored, padding is optional, and
 * the URL-safe letters (`-` and `_`) work too. Throws an Error with a message
 * for the user, which never repeats the input: it can be a secret.
 */
export function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  const compact = text.replaceAll(/\s+/gu, "").replaceAll("-", "+").replaceAll("_", "/");
  const body = compact.replace(/={1,2}$/u, "");
  if (/[^A-Za-z0-9+/]/u.test(body)) {
    throw new Error("This is not base64: it has characters that base64 does not use.");
  }
  if (body.length % 4 === 1 || (body.length !== compact.length && compact.length % 4 !== 0)) {
    throw new Error("This base64 is not complete: some characters are missing.");
  }
  return Uint8Array.from(atob(body), (c) => c.codePointAt(0) ?? 0);
}

/**
 * The text in `bytes`, or null when they are not text: bad UTF-8, or control
 * bytes other than tab, LF and CR. A byte order mark is kept, so that the text
 * encodes back to the same bytes.
 */
export function textOf(bytes: Uint8Array): string | null {
  if (bytes.some((b) => (b < 32 && b !== 9 && b !== 10 && b !== 13) || b === 127)) {
    return null;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Output name for an encoded file: append `.b64`. */
export function encodedName(name: string): string {
  return `${name || "text"}.b64`;
}

/** Output name for a decoded file: drop `.b64` or `.base64`, or make one up. */
export function decodedName(name: string, isText: boolean): string {
  const original = name.replace(/\.(?:b64|base64)$/iu, "");
  return original !== "" && original !== name ? original : `decoded.${isText ? "txt" : "bin"}`;
}
