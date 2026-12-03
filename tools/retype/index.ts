import type { Api } from "../../api.d.ts";
import {
  isValidMime,
  knowsType,
  OCTET_STREAM,
  sniffType,
  suggestName,
  TEXT_SCAN_LIMIT,
} from "./retype.ts";

const TYPE_SUGGESTIONS = [
  "text/plain",
  "text/html",
  "text/csv",
  "text/markdown",
  "application/json",
  "application/pdf",
  "application/zip",
  "application/gzip",
  OCTET_STREAM,
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
];

export default function init(api: Api) {
  let input: File | null = null;
  let typeText = "";
  let nameText = "";
  // The type the current name was last fitted to. Typing a type one key at a
  // time passes through unknown types, so we do not use the previous keystroke.
  let namedFor = OCTET_STREAM;
  let output: File | null = null;

  const setType = (type: string) => {
    typeText = type;
    if (knowsType(type)) {
      nameText = suggestName(nameText, namedFor, type);
      namedFor = type;
    }
    api.requestUpdate();
  };

  const detect = async (f: File) => {
    const head = new Uint8Array(await f.slice(0, TEXT_SCAN_LIMIT + 1).arrayBuffer());
    if (input === f) {
      setType(sniffType(head));
    }
  };

  const onFile = (f: File) => {
    input = f;
    nameText = f.name;
    typeText = f.type || OCTET_STREAM;
    namedFor = typeText;
    if (f.type === "" || f.type === OCTET_STREAM) {
      void detect(f);
    }
    api.requestUpdate();
  };

  const onClear = () => {
    input = null;
    output = null;
    api.requestUpdate();
  };

  api.onRender = () => {
    api.ui.window.setTitle("Change File Type");
    api.ui.window.setWidth(420);

    api.ui.file(input, {
      label: "Drop, paste, or choose a file",
      onFile,
      onClear,
    });
    if (!input) {
      return;
    }
    const current = input;

    api.ui.row(() => {
      api.ui.textInput(typeText, {
        label: "New type",
        placeholder: "text/plain",
        suggestions: TYPE_SUGGESTIONS,
        onChange: (v) => {
          setType(v.trim());
        },
      });
      api.ui.button("Detect", {
        variant: "subtle",
        onClick: () => void detect(current),
      });
    });

    const valid = isValidMime(typeText);
    if (!valid) {
      api.ui.label("The type must look like type/subtype, for example text/plain.", {
        tone: "muted",
      });
    }

    api.ui.textInput(nameText, {
      label: "File name",
      placeholder: "file name",
      onChange: (v) => {
        nameText = v;
        api.requestUpdate();
      },
    });

    if (valid) {
      const name = nameText.trim() || "blob";
      const type = typeText.trim().toLowerCase();
      if (
        !output ||
        output.name !== name ||
        output.type !== type ||
        output.lastModified !== current.lastModified ||
        output.size !== current.size
      ) {
        output = new File([current], name, { type, lastModified: current.lastModified });
      }
    } else {
      output = null;
    }
    api.ui.label("Result", { tone: "muted" });
    api.ui.file(output, { readOnly: true, label: "The file with its new type appears here" });
  };
}
