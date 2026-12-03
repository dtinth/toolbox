// Pure helpers for the Change File Type tool: sniff a type from bytes, check
// a MIME string, and suggest a file name for a new type.

export const OCTET_STREAM = "application/octet-stream";

/** Bytes beyond this size are not scanned for text (magic numbers still work). */
export const TEXT_SCAN_LIMIT = 8 * 1024 * 1024;

const startsWith = (bytes: Uint8Array, magic: number[], offset = 0): boolean =>
  bytes.length >= offset + magic.length && magic.every((b, i) => bytes[offset + i] === b);

const ascii = (s: string): number[] => [...new TextEncoder().encode(s)];

/** Whether `bytes` is valid UTF-8 with no control bytes except tab, LF and CR. */
export function looksLikeText(bytes: Uint8Array): boolean {
  for (const b of bytes) {
    if ((b < 32 && b !== 9 && b !== 10 && b !== 13) || b === 127) {
      return false;
    }
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

function isJson(bytes: Uint8Array): boolean {
  try {
    JSON.parse(new TextDecoder().decode(bytes));
    return true;
  } catch {
    return false;
  }
}

/** Guess a MIME type from the bytes. Never returns an empty string. */
export function sniffType(bytes: Uint8Array): string {
  if (startsWith(bytes, [137, 80, 78, 71, 13, 10, 26, 10])) {
    return "image/png";
  }
  if (startsWith(bytes, [255, 216, 255])) {
    return "image/jpeg";
  }
  if (startsWith(bytes, ascii("GIF87a")) || startsWith(bytes, ascii("GIF89a"))) {
    return "image/gif";
  }
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) {
    return "image/webp";
  }
  if (startsWith(bytes, ascii("%PDF-"))) {
    return "application/pdf";
  }
  if (startsWith(bytes, [80, 75, 3, 4]) || startsWith(bytes, [80, 75, 5, 6])) {
    return "application/zip";
  }
  if (startsWith(bytes, [31, 139])) {
    return "application/gzip";
  }
  if (bytes.length > 0 && bytes.length <= TEXT_SCAN_LIMIT && looksLikeText(bytes)) {
    return isJson(bytes) ? "application/json" : "text/plain";
  }
  return OCTET_STREAM;
}

/** Whether `type` has the shape `type/subtype` (parameters like `;charset=` are allowed). */
export function isValidMime(type: string): boolean {
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*(?:\s*;.*)?$/iu.test(type.trim());
}

// Known extensions per type. The first one is the one we suggest.
const EXTENSIONS: Record<string, string[]> = {
  "text/plain": ["txt", "text"],
  "application/json": ["json"],
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/gif": ["gif"],
  "image/webp": ["webp"],
  "application/pdf": ["pdf"],
  "application/zip": ["zip"],
  "application/gzip": ["gz"],
  [OCTET_STREAM]: ["bin"],
};

const baseType = (type: string): string => (type.split(";")[0] ?? "").trim().toLowerCase();

/** Whether we know a file extension for `type`. */
export function knowsType(type: string): boolean {
  return EXTENSIONS[baseType(type)] !== undefined;
}

/** The extension of `name` without the dot, lower case, or "" if it has none. */
function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
}

/**
 * Suggest a file name after the type changed from `oldType` to `newType`.
 * Only a name with no extension, or with the extension of the old type, is
 * changed. Anything else is kept, and so is the name for an unknown new type.
 */
export function suggestName(name: string, oldType: string, newType: string): string {
  const next = EXTENSIONS[baseType(newType)]?.[0];
  if (next === undefined) {
    return name;
  }
  const current = extensionOf(name);
  if (current === "") {
    return `${name || "blob"}.${next}`;
  }
  const old = EXTENSIONS[baseType(oldType || OCTET_STREAM)] ?? [];
  if (old.includes(current)) {
    return `${name.slice(0, -current.length)}${next}`;
  }
  return name;
}
