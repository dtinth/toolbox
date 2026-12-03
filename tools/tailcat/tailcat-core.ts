// Pure helpers for the Tailcat tool. No DOM, no WASM: easy to test.

/** Where the experimental browser build of Tailcat is hosted. */
export const TAILCAT_WEB_BASE = "https://tailscale.github.io/tailcat/";
/** The public DERP map Tailcat uses by default. It allows cross-origin reads. */
export const TAILCAT_DERP_MAP_URL = "https://tailcat.dev/derpmap.json";

/** Size of one slice of a file written to the tunnel. */
export const SEND_CHUNK_SIZE = 64 * 1024;

/**
 * Pull a Tailcat address ("tc…") out of what the user typed or pasted. It
 * accepts a bare address, or a whole line such as `tailcat tcAbc…` or the
 * CLI's `# 🐈 Server listening with new address: tcAbc…`. Returns null when
 * there is no address in the text.
 */
export function extractAddress(raw: string): string | null {
  const words = raw.split(/\s+/u);
  for (let i = words.length - 1; i >= 0; i--) {
    const word = words[i] ?? "";
    if (/^tc[A-Za-z0-9_-]{20,}$/u.test(word)) {
      return word;
    }
  }
  return null;
}

/** Join received chunks into one array. */
export function concatChunks(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const c of chunks) {
    total += c.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/** True if the start of the bytes is valid UTF-8 with no control characters except whitespace. */
export function looksLikeText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) {
    return false;
  }
  const head = bytes.subarray(0, 64 * 1024);
  for (const b of head) {
    if (b < 32 && b !== 9 && b !== 10 && b !== 13) {
      return false;
    }
  }
  try {
    // Streaming mode allows a character cut in two at the end of the slice.
    new TextDecoder("utf-8", { fatal: true }).decode(head, { stream: head.length < bytes.length });
    return true;
  } catch {
    return false;
  }
}

/** A name and type for received bytes. Tailcat sends no file name. */
export function receivedFileInfo(bytes: Uint8Array): { name: string; type: string } {
  return looksLikeText(bytes)
    ? { name: "tailcat-received.txt", type: "text/plain" }
    : { name: "tailcat-received.bin", type: "application/octet-stream" };
}

/** "1.5 MB" style size. */
export function formatBytes(n: number): string {
  if (n < 1024) {
    return `${n} B`;
  }
  const units = ["KB", "MB", "GB"];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

/** Turn a low-level error into a short message a person can act on. */
export function friendlyError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (/ping|timeout|deadline/iu.test(message)) {
    return "Could not reach the other side. Check that the address is right and that the receiver is still waiting.";
  }
  if (/Failed to fetch|NetworkError|Load failed/iu.test(message)) {
    return "Network error. Check your connection and try again.";
  }
  return message;
}
