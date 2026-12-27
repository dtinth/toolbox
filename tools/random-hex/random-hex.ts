/**
 * `size` random bytes as lowercase hex, two characters per byte, like
 * `openssl rand -hex <size>`.
 */
export function randomHex(size: number): string {
  // Decision: the result can be used as a secret, so the bytes come from the
  // browser's cryptographic random source. `Math.random` can be predicted.
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
