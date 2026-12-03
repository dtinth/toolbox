import { render, type VNode } from "preact";
import { autoUpdate, computePosition, flip, offset, shift } from "@floating-ui/dom";

export interface PopoverOptions {
  // Give the popover the width of its anchor.
  matchWidth?: boolean;
}

export interface Popover {
  // The element that holds the popover. Use it to tell if a target is inside.
  host: HTMLElement;
  // Draw new content. The root element must stay the same kind.
  update: (content: VNode) => void;
  close: () => void;
}

// Open a floating panel under an anchor. It is host chrome: rendered into a
// detached host in the anchor's own document (so it works in a popped-out
// window), above the clipped windows, and positioned with floating-ui. The
// content's root element must be `fixed left-0 top-0`. The caller handles
// outside presses and keys.
export function openPopover(
  anchor: HTMLElement,
  content: VNode,
  options: PopoverOptions = {},
): Popover {
  const doc = anchor.ownerDocument;
  const host = doc.createElement("div");
  host.dataset.toolboxChrome = "";
  doc.body.append(host);
  render(content, host);

  const pop = host.firstElementChild as HTMLElement;
  const stop = autoUpdate(
    anchor,
    pop,
    () => {
      void (async () => {
        if (options.matchWidth === true) {
          pop.style.width = `${anchor.getBoundingClientRect().width}px`;
        }
        const { x, y } = await computePosition(anchor, pop, {
          placement: "bottom-start",
          middleware: [offset(4), flip(), shift({ padding: 8 })],
        });
        pop.style.left = `${x}px`;
        pop.style.top = `${y}px`;
      })();
    },
    { animationFrame: true },
  );

  return {
    host,
    update: (next) => {
      render(next, host);
    },
    close: () => {
      stop();
      render(null, host);
      host.remove();
    },
  };
}
