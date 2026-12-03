import type { Api } from "../../api.d.ts";

const BROKEN_FOR_MS = 5000;

// A tool that breaks on demand, to try each way a tool can fail in a browser:
// its declarator, a tick subscriber, or a Custom widget. Each stays broken for a
// few seconds and then recovers by itself. A crashed frame draws no button, so
// recovery cannot depend on one. "Break the tick for good" never recovers by
// itself: only the notice's Restart gets out of it. (An init that throws is
// `Crash test (init)`.)
export default function init(api: Api) {
  const { h } = api.preact;
  let declaratorBrokenUntil = 0;
  let widgetBrokenUntil = 0;
  // Subscribed only while a tick failure is being tried: a tool that ticks for
  // life keeps the whole toolbox redrawing at 60fps.
  let stopTicking: (() => void) | null = null;

  const breakDeclarator = () => {
    declaratorBrokenUntil = Date.now() + BROKEN_FOR_MS;
    api.requestUpdate();
    // Re-collect once the time is up so the real window comes back.
    setTimeout(api.requestUpdate, BROKEN_FOR_MS + 50);
  };

  const breakTick = () => {
    const until = Date.now() + BROKEN_FOR_MS;
    stopTicking?.();
    stopTicking = api.tick(() => {
      if (Date.now() < until) {
        throw new Error("Crash test's tick broke on purpose; it recovers in a few seconds.");
      }
      stopTicking?.();
      stopTicking = null;
    });
  };

  const breakTickForGood = () => {
    stopTicking?.();
    stopTicking = api.tick(() => {
      throw new Error("Crash test's tick is broken for good; only Restart brings it back.");
    });
  };

  const breakWidget = () => {
    widgetBrokenUntil = Date.now() + BROKEN_FOR_MS;
    api.requestUpdate();
    setTimeout(api.requestUpdate, BROKEN_FOR_MS + 50);
  };

  api.onRender = () => {
    api.ui.window.setTitle("Crash test");
    if (Date.now() < declaratorBrokenUntil) {
      throw new Error("Crash test's declarator broke on purpose; it recovers in a few seconds.");
    }
    api.ui.label("Working normally.");
    api.ui.button("Break the declarator for 5 seconds", { onClick: breakDeclarator });
    api.ui.button("Break a tick for 5 seconds", { onClick: breakTick });
    api.ui.button("Break the tick for good", { onClick: breakTickForGood });
    api.ui.button("Break the custom widget for 5 seconds", { onClick: breakWidget });
    api.ui.custom(() => {
      if (Date.now() < widgetBrokenUntil) {
        throw new Error("Crash test's widget broke on purpose; it recovers in a few seconds.");
      }
      return h("div", null, "Custom widget working normally.");
    });
  };
}
