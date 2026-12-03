import type { Api } from "../../api.d.ts";
import {
  isValidMime,
  knowsType,
  OCTET_STREAM,
  sniffType,
  suggestName,
  TEXT_SCAN_LIMIT,
} from "./retype.ts";

const PRESETS = [
  "text/plain",
  "application/json",
  "image/png",
  "image/jpeg",
  "application/pdf",
  OCTET_STREAM,
];

function formatBytes(n: number): string {
  if (n < 1024) {
    return `${n} B`;
  }
  if (n < 1024 * 1024) {
    return `${(n / 1024).toFixed(1)} KB`;
  }
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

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

    api.ui.label(
      `Now: ${current.type || OCTET_STREAM} · ${formatBytes(current.size)} · ${current.name}`,
    );

    api.ui.label("New type:");
    api.ui.textInput(typeText, {
      placeholder: "text/plain",
      onChange: (v) => {
        setType(v.trim());
      },
    });
    // Rows do not wrap, so the presets go in two short rows.
    for (const group of [PRESETS.slice(0, 3), PRESETS.slice(3)]) {
      api.ui.row(() => {
        for (const preset of group) {
          api.ui.button(preset, {
            onClick: () => {
              setType(preset);
            },
          });
        }
      });
    }
    api.ui.row(() => {
      api.ui.button("Detect from content", { onClick: () => void detect(current) });
    });

    api.ui.label("File name:");
    api.ui.textInput(nameText, {
      placeholder: "file name",
      onChange: (v) => {
        nameText = v;
        api.requestUpdate();
      },
    });

    api.ui.label("Result:");
    if (isValidMime(typeText)) {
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
      api.ui.label("The type must look like type/subtype, for example text/plain.");
    }
    api.ui.file(output, { readOnly: true, label: "The file with its new type appears here" });
  };
}
