import type { Api } from "../../api.d.ts";
import { decodeBase64, decodedName, encodeBase64, encodedName, textOf } from "./base64.ts";

type Mode = "encode" | "decode";

interface Result {
  file: File;
  /** What the Copy button copies. Null when the result is not text. */
  text: string | null;
}

// Decision: the input can be a secret, such as a private key. This tool keeps
// it in memory only. Do not save it (localStorage, URL), log it, send it, or
// put it in a toast, a window title or an error message.
export default function init(api: Api) {
  let mode: Mode = "encode";
  let file: File | null = null;
  let typed = "";
  let result: Result | null = null;
  let problem = "";
  // Reading a file takes a moment. Only the newest run may set the result.
  let run = 0;

  const convert = async (source: Blob, name: string): Promise<Result> => {
    if (mode === "encode") {
      const text = encodeBase64(new Uint8Array(await source.arrayBuffer()));
      return { file: new File([text], encodedName(name), { type: "text/plain" }), text };
    }
    const bytes = decodeBase64(await source.text());
    const text = textOf(bytes);
    const type = text === null ? "" : "text/plain";
    return { file: new File([bytes], decodedName(name, text !== null), { type }), text };
  };

  const update = async () => {
    run++;
    const current = run;
    result = null;
    problem = "";
    api.requestUpdate();
    if (file === null && typed === "") {
      return;
    }
    try {
      const next = await convert(file ?? new Blob([typed]), file?.name ?? "");
      if (current === run) {
        result = next;
      }
    } catch (error) {
      if (current === run) {
        problem = (error as Error).message;
      }
    }
    api.requestUpdate();
  };

  // The text is ready before the click, so the write starts at once. Safari
  // only allows it while the click is fresh.
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      api.toast.show("Copied", { duration: 2000 });
    } catch {
      api.toast.show("Could not copy. Tap the result box and use its menu.", { duration: 5000 });
    }
  };

  api.onRender = () => {
    const encoding = mode === "encode";
    api.ui.window.setTitle("Base64");
    api.ui.window.setWidth(420);

    api.ui.segmented(mode, {
      options: [
        { value: "encode", label: "Encode" },
        { value: "decode", label: "Decode" },
      ],
      onChange: (v) => {
        mode = v as Mode;
        void update();
      },
    });

    api.ui.file(file, {
      label: encoding ? "Choose, drop, or paste a file" : "Choose, drop, or paste a base64 file",
      onFile: (f) => {
        file = f;
        void update();
      },
      onClear: () => {
        file = null;
        void update();
      },
    });
    // A text field changes CRLF line endings to LF, so a file never goes
    // through it. The file is what counts while there is one.
    if (file === null) {
      api.ui.textarea(typed, {
        label: encoding ? "Or type or paste text" : "Or paste base64",
        rows: 4,
        onChange: (v) => {
          typed = v;
          void update();
        },
      });
    }

    api.ui.identityGroup("result");
    if (problem === "") {
      const size =
        encoding && result !== null && result.text !== null
          ? `: ${result.text.length} characters, one line`
          : "";
      api.ui.label(`Result${size}`, { tone: "muted" });
    } else {
      api.ui.label(problem);
    }
    api.ui.file(result?.file ?? null, {
      readOnly: true,
      label: encoding ? "The base64 appears here" : "The decoded file appears here",
    });
    const text = result?.text ?? "";
    if (text !== "") {
      api.ui.button(encoding ? "Copy base64" : "Copy text", {
        variant: "primary",
        onClick: () => void copy(text),
      });
    }
  };
}
