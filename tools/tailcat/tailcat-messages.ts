// Messages between the tool and the sandboxed iframe that runs Tailcat.
//
// The two sides talk with postMessage. Everything that comes from the iframe
// is untrusted, so it is checked here before it is used. Pure code, no DOM.
import { extractAddress } from "./tailcat-core.ts";

/** A reply to a request, matched by id. */
export type ResponseEvent =
  | { t: "res"; id: number; ok: true; value: unknown }
  | { t: "res"; id: number; ok: false; error: string };

export type SandboxEvent =
  | ResponseEvent
  | { t: "progress"; fraction: number; message: string }
  | { t: "conn"; listenerId: number; connId: number };

const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;

/** Check the shape of a message from the iframe. Returns null if it is not one we know. */
export function parseSandboxEvent(data: unknown): SandboxEvent | null {
  if (typeof data !== "object" || data === null) {
    return null;
  }
  const m = data as Record<string, unknown>;
  if (m.t === "res" && isId(m.id)) {
    if (m.ok === true) {
      return { t: "res", id: m.id, ok: true, value: m.value };
    }
    if (m.ok === false && typeof m.error === "string") {
      return { t: "res", id: m.id, ok: false, error: m.error.slice(0, 500) };
    }
    return null;
  }
  if (m.t === "progress" && typeof m.fraction === "number" && typeof m.message === "string") {
    const fraction = Number.isFinite(m.fraction) ? Math.min(1, Math.max(0, m.fraction)) : 0;
    return { t: "progress", fraction, message: m.message.slice(0, 200) };
  }
  if (m.t === "conn" && isId(m.listenerId) && isId(m.connId)) {
    return { t: "conn", listenerId: m.listenerId, connId: m.connId };
  }
  return null;
}

/** Check the value of a reply to "listen". */
export function parseListenValue(v: unknown): { listenerId: number; addr: string } | null {
  const o = v as { listenerId?: unknown; addr?: unknown } | null;
  if (typeof o !== "object" || o === null) {
    return null;
  }
  return isId(o.listenerId) && typeof o.addr === "string" && extractAddress(o.addr) === o.addr
    ? { listenerId: o.listenerId, addr: o.addr }
    : null;
}

/** Check the value of a reply to "dial". */
export function parseDialValue(v: unknown): { connId: number } | null {
  const o = v as { connId?: unknown } | null;
  return typeof o === "object" && o !== null && isId(o.connId) ? { connId: o.connId } : null;
}

/** Check the value of a reply to "read": a buffer, or null at end of stream. */
export function parseReadValue(v: unknown): { data: ArrayBuffer | null } | null {
  const o = v as { data?: unknown } | null;
  if (typeof o !== "object" || o === null) {
    return null;
  }
  if (o.data === null) {
    return { data: null };
  }
  return o.data instanceof ArrayBuffer ? { data: o.data } : null;
}

/** Keeps track of requests that wait for a reply. */
export class PendingRequests {
  private nextId = 1;
  private readonly waiting = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();

  /** Start a request. Send `id` with the message, and await `promise`. */
  create(): { id: number; promise: Promise<unknown> } {
    const id = this.nextId++;
    const promise = new Promise<unknown>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
    });
    return { id, promise };
  }

  /** Finish the request a reply is for. False if no request has that id. */
  settle(reply: ResponseEvent): boolean {
    const entry = this.waiting.get(reply.id);
    if (entry === undefined) {
      return false;
    }
    this.waiting.delete(reply.id);
    if (reply.ok) {
      entry.resolve(reply.value);
    } else {
      entry.reject(new Error(reply.error));
    }
    return true;
  }

  /** Fail every request that waits, for example when the iframe is gone. */
  rejectAll(error: Error): void {
    const all = [...this.waiting.values()];
    this.waiting.clear();
    for (const entry of all) {
      entry.reject(error);
    }
  }

  get size(): number {
    return this.waiting.size;
  }
}
