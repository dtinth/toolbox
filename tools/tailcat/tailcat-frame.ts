// The page that runs inside the sandboxed iframe (as its `srcdoc`).
//
// It loads the Tailcat browser build and offers it to the tool over
// postMessage. The iframe has an opaque origin, so the loaded code cannot read
// the toolbox's storage or DOM. The script is a plain string because it is
// not part of the tool's bundle: it runs on its own in the iframe.
//
// Requests from the tool: { t: "req", id, op, ...args }. Replies:
// { t: "res", id, ok, value | error }. Other messages: "progress" while
// loading, and "conn" when a peer connects to a listener.

const FRAME_SCRIPT = String.raw`
"use strict";
const BASE = __BASE__;
const DERP = __DERP__;
const host = window.parent;
const conns = new Map();
const listeners = new Map();
let nextId = 1;
let api = null;

const post = (message, transfer) => host.postMessage(message, "*", transfer || []);
const progress = (fraction, message) => post({ t: "progress", fraction, message });

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error("Could not load " + src));
    document.head.append(el);
  });
}

async function fetchWasm() {
  const res = await fetch(BASE + "main.wasm.gz");
  if (!res.ok || !res.body) {
    throw new Error("Could not load the Tailcat WASM (HTTP " + res.status + ")");
  }
  const size = Number(res.headers.get("Content-Length")) || 0;
  let loaded = 0;
  const counted = res.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      loaded += chunk.byteLength;
      progress(size > 0 ? loaded / size : 0, "Loading Tailcat… " + (loaded / (1 << 20)).toFixed(1) + " MB");
      controller.enqueue(chunk);
    },
  }));
  return new Response(counted.pipeThrough(new DecompressionStream("gzip")), {
    headers: { "Content-Type": "application/wasm" },
  });
}

async function init() {
  if (api) {
    return;
  }
  progress(0, "Loading Tailcat…");
  await loadScript(BASE + "wasm_exec.js");
  const go = new globalThis.Go();
  const ready = new Promise((resolve) => { globalThis.onTailcatReady = resolve; });
  const { instance } = await WebAssembly.instantiateStreaming(await fetchWasm(), go.importObject);
  go.run(instance);
  await ready;
  if (typeof globalThis.tailcatListen !== "function" || typeof globalThis.tailcatDial !== "function") {
    throw new TypeError("The Tailcat build does not have the expected functions. The experimental API may have changed.");
  }
  api = { listen: globalThis.tailcatListen, dial: globalThis.tailcatDial };
}

const getConn = (id) => {
  const conn = conns.get(id);
  if (!conn) {
    throw new Error("Unknown connection");
  }
  return conn;
};

async function handle(m) {
  switch (m.op) {
    case "init":
      await init();
      return [null];
    case "listen": {
      await init();
      const listenerId = nextId++;
      const l = await api.listen({
        derpMapURL: DERP,
        onConnection: (conn) => {
          const connId = nextId++;
          conns.set(connId, conn);
          post({ t: "conn", listenerId, connId });
        },
      });
      listeners.set(listenerId, l);
      return [{ listenerId, addr: l.addr }];
    }
    case "listenClose":
      listeners.get(m.listenerId)?.close();
      listeners.delete(m.listenerId);
      return [null];
    case "dial": {
      await init();
      if (typeof m.addr !== "string") {
        throw new TypeError("Bad address");
      }
      const conn = await api.dial({ addr: m.addr, derpMapURL: DERP });
      const connId = nextId++;
      conns.set(connId, conn);
      return [{ connId }];
    }
    case "read": {
      const bytes = await getConn(m.connId).read();
      return bytes === null ? [{ data: null }] : [{ data: bytes.buffer }, [bytes.buffer]];
    }
    case "write":
      if (!(m.data instanceof ArrayBuffer)) {
        throw new TypeError("Bad data");
      }
      await getConn(m.connId).write(new Uint8Array(m.data));
      return [null];
    case "closeWrite":
      await getConn(m.connId).closeWrite();
      return [null];
    case "close":
      conns.get(m.connId)?.close();
      conns.delete(m.connId);
      return [null];
    default:
      throw new Error("Unknown request");
  }
}

window.addEventListener("message", async (event) => {
  if (event.source !== host) {
    return;
  }
  const m = event.data;
  if (!m || m.t !== "req" || typeof m.id !== "number" || typeof m.op !== "string") {
    return;
  }
  try {
    const [value, transfer] = await handle(m);
    post({ t: "res", id: m.id, ok: true, value }, transfer);
  } catch (err) {
    post({ t: "res", id: m.id, ok: false, error: String((err && err.message) || err) });
  }
});
post({ t: "progress", fraction: 0, message: "Starting…" });
`;

/** The HTML for the iframe's `srcdoc`. */
export function frameHtml(base: string, derpMapUrl: string): string {
  const script = FRAME_SCRIPT.replace("__BASE__", JSON.stringify(base)).replace(
    "__DERP__",
    JSON.stringify(derpMapUrl),
  );
  return `<!doctype html><meta charset="utf-8"><script>${script}</script>`;
}
