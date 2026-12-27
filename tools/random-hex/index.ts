import type { Api } from "../../api.d.ts";
import { randomHex } from "./random-hex.ts";

const SIZES = [8, 16, 32, 64];

// Decision: the result can be used as a secret. This tool keeps it in memory
// only. Do not save it (localStorage, URL), log it, send it, or put it in a
// toast or a window title. A reload gives a new one.
export default function init(api: Api) {
  const { h, signal } = api.preact;
  let size = 32;
  const hex = signal(randomHex(size));

  const generate = () => {
    hex.value = randomHex(size);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(hex.value);
      api.toast.show("Copied", { duration: 2000 });
    } catch {
      api.toast.show("Could not copy. Select the text and copy it.", { duration: 5000 });
    }
  };

  api.onRender = () => {
    api.ui.window.setTitle("Random hex");
    api.ui.window.setWidth(420);

    // Short labels, so that the row fits a narrow phone.
    api.ui.label("Size in bytes", { tone: "muted" });
    api.ui.segmented(String(size), {
      options: SIZES.map((n) => ({ value: String(n), label: String(n) })),
      onChange: (v) => {
        size = Number(v);
        generate();
        api.requestUpdate();
      },
    });
    api.ui.label(`Result: ${size * 2} characters`, { tone: "muted" });

    // Not `ui.copyableText`: that cuts a long value off and its text cannot be
    // selected. This shows every character, and one tap selects them all.
    api.ui.custom(() =>
      h(
        "output",
        {
          "aria-label": "Random hex",
          class: api.tw`
            block break-all select-all rounded-[4px] border border-toolbox-border
            bg-toolbox-deepest px-3 py-2 font-mono text-[14px] text-toolbox-text
          `,
        },
        hex.value,
      ),
    );

    api.ui.row(() => {
      api.ui.button("Copy", { variant: "primary", onClick: () => void copy() });
      api.ui.button("New", { onClick: generate });
    });
  };
}
