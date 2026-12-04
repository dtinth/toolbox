// Runs the experimental Tailcat browser build (Go compiled to WASM) in a
// sandboxed iframe and talks to it with postMessage.
//
// Decision: the code comes from its public home and is not pinned, so it must not run
// in the toolbox's own origin, where the other tools keep their data. The
// iframe has `sandbox="allow-scripts"` and no `allow-same-origin`. It gets an
// opaque origin: no access to our storage, cookies or DOM. Nothing is
// vendored. The files are fetched when the user starts a transfer.
import { TAILCAT_DERP_MAP_URL, TAILCAT_WEB_BASE } from "./tailcat-core.ts";
import { frameHtml } from "./tailcat-frame.ts";
import {
  PendingRequests,
  parseDialValue,
  parseListenValue,
  parseReadValue,
  parseSandboxEvent,
} from "./tailcat-messages.ts";

/** A tunneled TCP stream. */
export interface TailcatConn {
  /** Resolves to null at end of stream. Do not call twice at once. */
  read: () => Promise<Uint8Array | null>;
  write: (data: Uint8Array) => Promise<void>;
  /** Half-close: tell the peer that no more data will come. */
  closeWrite: () => Promise<void>;
  /** Resolves when the other side has been told. Never rejects. */
  close: () => Promise<void>;
}

export interface TailcatListener {
  /** The "tc…" address to give to the sender. */
  addr: string;
  /** Resolves when the listener is closed. Never rejects. */
  close: () => Promise<void>;
}

export interface TailcatApi {
  listen: (onConnection: (conn: TailcatConn) => void) => Promise<TailcatListener>;
  dial: (addr: string) => Promise<TailcatConn>;
}

/** Called with a fraction from 0 to 1, and a short status text. */
export type LoadReport = (fraction: number, message: string) => void;

interface Session {
  iframe: HTMLIFrameElement;
  api: Promise<TailcatApi>;
  stop: () => void;
}

let session: Session | null = null;

function startSession(report: LoadReport): Session {
  const iframe = document.createElement("iframe");
  // Decision: no allow-same-origin. The frame gets an opaque origin, so the
  // unpinned Tailcat code cannot read the other tools' data.
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.setAttribute("aria-hidden", "true");
  iframe.tabIndex = -1;
  iframe.style.cssText = "display:none";
  iframe.srcdoc = frameHtml(TAILCAT_WEB_BASE, TAILCAT_DERP_MAP_URL);

  const pending = new PendingRequests();
  const incoming = new Map<number, (conn: TailcatConn) => void>();
  let currentReport: LoadReport | null = report;

  const loaded = new Promise<Window>((resolve, reject) => {
    iframe.addEventListener("load", () => {
      if (iframe.contentWindow === null) {
        reject(new Error("Could not start the Tailcat sandbox"));
      } else {
        resolve(iframe.contentWindow);
      }
    });
  });

  const request = async (
    op: string,
    args: Record<string, unknown> = {},
    transfer: Transferable[] = [],
  ): Promise<unknown> => {
    const target = await loaded;
    const { id, promise } = pending.create();
    // The target origin must be "*": an opaque origin cannot be named.
    target.postMessage({ t: "req", id, op, ...args }, "*", transfer);
    return promise;
  };

  const makeConn = (connId: number): TailcatConn => ({
    async read() {
      const value = parseReadValue(await request("read", { connId }));
      if (value === null) {
        throw new Error("Bad reply from the Tailcat sandbox");
      }
      return value.data === null ? null : new Uint8Array(value.data);
    },
    async write(data) {
      // Transfer the buffer when we own all of it. Otherwise copy.
      const buffer =
        data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
          ? (data.buffer as ArrayBuffer)
          : new Uint8Array(data).buffer;
      await request("write", { connId, data: buffer }, [buffer]);
    },
    async closeWrite() {
      await request("closeWrite", { connId });
    },
    async close() {
      await request("close", { connId }).catch(() => undefined);
    },
  });

  const onMessage = (event: MessageEvent) => {
    // Only the iframe we made. Everything it sends is checked.
    if (event.source === null || event.source !== iframe.contentWindow) {
      return;
    }
    const msg = parseSandboxEvent(event.data);
    if (msg === null) {
      return;
    }
    if (msg.t === "res") {
      pending.settle(msg);
    } else if (msg.t === "progress") {
      currentReport?.(msg.fraction, msg.message);
    } else {
      const handler = incoming.get(msg.listenerId);
      if (handler === undefined) {
        // Nobody wants it. Close it on the other side.
        void makeConn(msg.connId).close();
      } else {
        handler(makeConn(msg.connId));
      }
    }
  };
  window.addEventListener("message", onMessage);
  document.body.append(iframe);

  const stop = () => {
    window.removeEventListener("message", onMessage);
    pending.rejectAll(new Error("Tailcat was stopped"));
    iframe.remove();
  };

  const api = (async (): Promise<TailcatApi> => {
    await request("init");
    currentReport = null;
    return {
      async listen(onConnection) {
        const value = parseListenValue(await request("listen"));
        if (value === null) {
          throw new Error("Bad reply from the Tailcat sandbox");
        }
        incoming.set(value.listenerId, onConnection);
        return {
          addr: value.addr,
          async close() {
            incoming.delete(value.listenerId);
            await request("listenClose", { listenerId: value.listenerId }).catch(() => undefined);
          },
        };
      },
      async dial(addr) {
        const value = parseDialValue(await request("dial", { addr }));
        if (value === null) {
          throw new Error("Bad reply from the Tailcat sandbox");
        }
        return makeConn(value.connId);
      },
    };
  })();
  return { iframe, api, stop };
}

/**
 * Start Tailcat, or reuse the running one. A failed start can be retried.
 * Call `unloadTailcat` when the transfer is over.
 */
export async function loadTailcat(report: LoadReport): Promise<TailcatApi> {
  session ??= startSession(report);
  const current = session;
  try {
    return await current.api;
  } catch (error) {
    if (session === current) {
      unloadTailcat();
    }
    throw error;
  }
}

/** Remove the iframe and end every connection. The next load starts fresh. */
export function unloadTailcat(): void {
  session?.stop();
  session = null;
}
