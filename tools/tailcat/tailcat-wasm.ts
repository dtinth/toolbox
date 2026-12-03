// Loads the experimental Tailcat browser build (Go compiled to WASM) from
// its public home, and wraps its two global functions.
//
// Nothing is vendored. The files are fetched when the user starts a transfer.
// The JS API is documented in web/main_js.go in the Tailcat repo.
import { TAILCAT_DERP_MAP_URL, TAILCAT_WEB_BASE } from "./tailcat-core.ts";

/** A tunneled TCP stream, as returned by the WASM build. */
export interface TailcatConn {
  port: number;
  /** Resolves to null at end of stream. Do not call twice at once. */
  read: () => Promise<Uint8Array | null>;
  write: (data: Uint8Array) => Promise<void>;
  /** Half-close: tell the peer that no more data will come. */
  closeWrite: () => Promise<void>;
  close: () => void;
}

export interface TailcatListener {
  /** The "tc…" address to give to the sender. */
  addr: string;
  close: () => void;
}

interface TailcatGlobals {
  tailcatListen: (opts: {
    derpMapURL: string;
    onConnection: (conn: TailcatConn) => void;
  }) => Promise<{ addr: string; privateKeyJSON: string; close: () => void }>;
  tailcatDial: (opts: { addr: string; derpMapURL: string; port?: number }) => Promise<TailcatConn>;
}

export interface TailcatApi {
  listen: (onConnection: (conn: TailcatConn) => void) => Promise<TailcatListener>;
  dial: (addr: string) => Promise<TailcatConn>;
}

/** Called with a fraction from 0 to 1, and a short status text. */
export type LoadReport = (fraction: number, message: string) => void;

interface GoRuntime {
  importObject: WebAssembly.Imports;
  run: (instance: WebAssembly.Instance) => Promise<void>;
}

type TailcatScope = Partial<TailcatGlobals> & {
  Go?: new () => GoRuntime;
  onTailcatReady?: () => void;
};

let loading: Promise<TailcatApi> | null = null;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.addEventListener("load", () => {
      resolve();
    });
    el.addEventListener("error", () => {
      reject(new Error(`Could not load ${src}`));
    });
    document.head.append(el);
  });
}

async function fetchWasm(report: LoadReport): Promise<Response> {
  const res = await fetch(`${TAILCAT_WEB_BASE}main.wasm.gz`);
  if (!res.ok || !res.body) {
    throw new Error(`Could not load the Tailcat WASM (HTTP ${res.status})`);
  }
  const size = Number(res.headers.get("Content-Length")) || 0;
  let loaded = 0;
  const counted = res.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        loaded += chunk.byteLength;
        report(
          size > 0 ? loaded / size : 0,
          `Loading Tailcat… ${(loaded / (1 << 20)).toFixed(1)} MB`,
        );
        controller.enqueue(chunk);
      },
    }),
  );
  const wasm = counted.pipeThrough(
    new DecompressionStream("gzip") as ReadableWritablePair<Uint8Array, Uint8Array>,
  );
  return new Response(wasm, { headers: { "Content-Type": "application/wasm" } });
}

async function load(report: LoadReport): Promise<TailcatApi> {
  report(0, "Loading Tailcat…");
  await loadScript(`${TAILCAT_WEB_BASE}wasm_exec.js`);
  const g = globalThis as unknown as TailcatScope;
  if (typeof g.Go !== "function") {
    throw new TypeError("The Tailcat loader did not define Go");
  }
  const go = new g.Go();
  const ready = new Promise<void>((resolve) => {
    g.onTailcatReady = resolve;
  });
  const { instance } = await WebAssembly.instantiateStreaming(
    await fetchWasm(report),
    go.importObject,
  );
  // run() resolves only when the Go program exits, so do not await it.
  void go.run(instance);
  await ready;
  const { tailcatListen, tailcatDial } = g;
  if (typeof tailcatListen !== "function" || typeof tailcatDial !== "function") {
    throw new TypeError(
      "The Tailcat build does not have the expected functions. The experimental API may have changed.",
    );
  }
  return {
    async listen(onConnection) {
      const l = await tailcatListen({ derpMapURL: TAILCAT_DERP_MAP_URL, onConnection });
      return { addr: l.addr, close: l.close };
    },
    dial: (addr) => tailcatDial({ addr, derpMapURL: TAILCAT_DERP_MAP_URL }),
  };
}

/** Load Tailcat once. Later calls share the result. A failed load can be retried. */
export function loadTailcat(report: LoadReport): Promise<TailcatApi> {
  loading ??= (async () => {
    try {
      return await load(report);
    } catch (error) {
      loading = null;
      throw error;
    }
  })();
  return loading;
}
