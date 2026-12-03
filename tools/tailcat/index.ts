import type { Api, Progress } from "../../api.d.ts";
import {
  SEND_CHUNK_SIZE,
  concatChunks,
  extractAddress,
  formatBytes,
  friendlyError,
  receivedFileInfo,
} from "./tailcat-core.ts";
import { loadTailcat, type TailcatConn, type TailcatListener } from "./tailcat-wasm.ts";

type Mode = "send" | "receive";
type ReceivePhase = "idle" | "starting" | "waiting" | "receiving" | "done" | "failed";

/** Load the WASM, turning its progress into toast progress. */
function load(progress: Progress) {
  let last = 0;
  return loadTailcat((fraction, message) => {
    const pct = Math.round(fraction * 100);
    progress.report({ message, increment: Math.max(0, pct - last) });
    last = Math.max(last, pct);
  });
}

export default function init(api: Api) {
  let mode: Mode = "receive";

  // Send side.
  let file: File | null = null;
  let text = "";
  let addrInput = "";
  let sending = false;
  let sendStatus = "";

  // Receive side.
  let phase: ReceivePhase = "idle";
  let listener: TailcatListener | null = null;
  let activeConn: TailcatConn | null = null;
  let address = "";
  let receivedBytes = 0;
  let result: File | null = null;
  let receiveError = "";

  const update = () => {
    api.requestUpdate();
  };

  // ---- Send ----

  const send = async () => {
    const addr = extractAddress(addrInput);
    if (addr === null) {
      api.toast.show("Paste the receiver's address first. It starts with “tc”.", {
        duration: 4000,
      });
      return;
    }
    const source: Blob | null = file ?? (text === "" ? null : new Blob([text]));
    if (source === null) {
      api.toast.show("Choose a file or type some text to send.", { duration: 4000 });
      return;
    }
    sending = true;
    sendStatus = "";
    update();
    let conn: TailcatConn | null = null;
    try {
      await api.withProgress({ title: "Sending with Tailcat" }, async (progress) => {
        const tailcat = await load(progress);
        progress.report({ message: "Connecting…" });
        conn = await tailcat.dial(addr);
        let sent = 0;
        let last = 0;
        // The loop is sequential on purpose: each write waits for the tunnel.
        /* eslint-disable no-await-in-loop */
        while (sent < source.size) {
          const end = Math.min(sent + SEND_CHUNK_SIZE, source.size);
          const chunk = new Uint8Array(await source.slice(sent, end).arrayBuffer());
          await conn.write(chunk);
          sent = end;
          const pct = Math.round((sent / source.size) * 100);
          progress.report({
            message: `Sending… ${formatBytes(sent)} of ${formatBytes(source.size)}`,
            increment: pct - last,
          });
          last = pct;
        }
        /* eslint-enable no-await-in-loop */
        await conn.closeWrite();
        progress.report({ message: "Waiting for the receiver to confirm…" });
        // The receiver closing its side confirms that all data arrived.
        // eslint-disable-next-line no-await-in-loop
        while ((await conn.read()) !== null) {
          // Discard anything the peer sends back.
        }
        sendStatus = `Sent ${formatBytes(source.size)}.`;
      });
    } catch (error) {
      sendStatus = `Failed: ${friendlyError(error)}`;
    } finally {
      (conn as TailcatConn | null)?.close();
      sending = false;
      update();
    }
  };

  // ---- Receive ----

  const stopListening = () => {
    activeConn?.close();
    activeConn = null;
    listener?.close();
    listener = null;
  };

  const readAll = async (conn: TailcatConn) => {
    const chunks: Uint8Array[] = [];
    try {
      // eslint-disable-next-line no-await-in-loop
      for (let chunk = await conn.read(); chunk !== null; chunk = await conn.read()) {
        chunks.push(chunk);
        receivedBytes += chunk.length;
        update();
      }
      const bytes = concatChunks(chunks);
      const info = receivedFileInfo(bytes);
      result = new File([bytes], info.name, { type: info.type });
      phase = "done";
    } catch (error) {
      receiveError = friendlyError(error);
      phase = "failed";
    } finally {
      conn.close();
      activeConn = null;
      // One transfer per start. Stop waiting for more.
      listener?.close();
      listener = null;
      update();
    }
  };

  const onConnection = (conn: TailcatConn) => {
    if (activeConn !== null || phase !== "waiting") {
      conn.close();
      return;
    }
    activeConn = conn;
    phase = "receiving";
    receivedBytes = 0;
    update();
    void readAll(conn);
  };

  const startReceiving = async () => {
    stopListening();
    phase = "starting";
    result = null;
    receiveError = "";
    address = "";
    receivedBytes = 0;
    update();
    try {
      await api.withProgress({ title: "Starting Tailcat" }, async (progress) => {
        const tailcat = await load(progress);
        progress.report({ message: "Getting an address…" });
        listener = await tailcat.listen(onConnection);
        address = listener.addr;
      });
      phase = "waiting";
    } catch (error) {
      receiveError = friendlyError(error);
      phase = "failed";
    }
    update();
  };

  const cancelReceiving = () => {
    stopListening();
    phase = "idle";
    address = "";
    update();
  };

  // ---- UI ----

  const renderSend = () => {
    const ui = api.ui;
    ui.file(file, {
      label: "Choose, drop, or paste a file to send",
      onFile: (f) => {
        file = f;
        update();
      },
      onClear: () => {
        file = null;
        update();
      },
    });
    if (file === null) {
      ui.textarea(text, {
        placeholder: "…or type text to send",
        rows: 3,
        onChange: (v) => {
          text = v;
          update();
        },
      });
    }
    ui.label("Receiver's address:");
    ui.textInput(addrInput, {
      placeholder: "tc… (from the receiver)",
      onChange: (v) => {
        addrInput = v;
        update();
      },
    });
    ui.button(sending ? "Sending…" : "Send", {
      onClick: () => {
        if (!sending) {
          void send();
        }
      },
    });
    if (sendStatus !== "") {
      ui.label(sendStatus);
    }
  };

  const renderReceive = () => {
    const ui = api.ui;
    switch (phase) {
      case "idle": {
        ui.label("Get an address, then give it to the sender.");
        ui.button("Start receiving", {
          onClick: () => {
            void startReceiving();
          },
        });
        break;
      }
      case "starting": {
        ui.label("Starting…");
        break;
      }
      case "waiting": {
        ui.label("Waiting for the sender. Give them this address:");
        ui.copyableText(address);
        ui.label("To send from a terminal: tailcat <address> < file");
        ui.button("Stop", { onClick: cancelReceiving });
        break;
      }
      case "receiving": {
        ui.label(`Receiving… ${formatBytes(receivedBytes)}`);
        ui.button("Stop", { onClick: cancelReceiving });
        break;
      }
      case "done": {
        ui.label(`Received ${formatBytes(receivedBytes)}.`);
        break;
      }
      case "failed": {
        ui.label(`Failed: ${receiveError}`);
        break;
      }
    }
    if (phase === "done" || phase === "failed") {
      ui.button("Receive again", {
        onClick: () => {
          void startReceiving();
        },
      });
    }
    if (result !== null) {
      ui.file(result, { readOnly: true, label: "Received data" });
    }
  };

  api.onRender = () => {
    api.ui.window.setTitle("Tailcat");
    // Fixed width so the long address truncates instead of stretching the window.
    api.ui.window.setWidth(420);
    api.ui.label(
      "Experimental. Loads Tailcat's browser build (about 7 MB) from tailscale.github.io when you start. Data goes end-to-end encrypted through public relays.",
    );
    api.ui.segmented(mode, {
      options: [
        { value: "receive", label: "Receive" },
        { value: "send", label: "Send" },
      ],
      onChange: (v) => {
        mode = v === "send" ? "send" : "receive";
        update();
      },
    });
    if (mode === "send") {
      renderSend();
    } else {
      renderReceive();
    }
  };
}
