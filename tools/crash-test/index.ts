import type { Api } from "../../api.d.ts";

const BROKEN_FOR_MS = 5000;

// A tool that throws on its next frame, to try the Crash notice in a browser.
// A crashed frame draws no button, so recovery has to come from the tool itself:
// it stays broken for a few seconds, and the tick that re-collects it every frame
// lets it recover once the time is up.
export default function init(api: Api) {
  let brokenUntil = 0;
  api.tick(() => {});
  api.onRender = () => {
    api.ui.window.setTitle("Crash test");
    if (Date.now() < brokenUntil) {
      throw new Error(`Crash test broke on purpose; it recovers in a few seconds.`);
    }
    api.ui.row(() => {
      api.ui.label("Working normally.");
      api.ui.button("Break for 5 seconds", {
        onClick: () => {
          brokenUntil = Date.now() + BROKEN_FOR_MS;
          api.requestUpdate();
        },
      });
    });
  };
}
