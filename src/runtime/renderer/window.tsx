import { Fragment, h, render, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { type ChildNode, type WindowNode } from "../collector.ts";
import { type Slot } from "../runtime.ts";
import { MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH } from "../window-manager.ts";
import { type DockTarget, type Rect } from "../docking.ts";
import { type PopoutContext } from "../popout.ts";
import { WindowMenuBar } from "./menu-bar.tsx";
import { mapChildren, renderNode } from "./nodes.tsx";
import { UNPLACED, useAutoPlacement, useWindowDrag, useWindowResize } from "./window-gestures.tsx";

/**
 * Bundles the window-chrome concerns that window rendering needs.
 * Pure node rendering (labels, buttons, inputs, etc.) does not receive this context.
 */
export interface RenderContext {
  slots: ReadonlyMap<string, Slot>;
  activeWindowId: string | null;
  onFocusWindow: (id: string) => void;
  onMoveWindow: (id: string, x: number, y: number) => void;
  onResizeWindow: (id: string, width: number, height: number) => void;
  /** Docking, when the host has a Layout. Absent, every window floats. */
  dock?: DockContext;
  /** Pop-out, when the host offers it. Absent, no window has a pop-out button. */
  popout?: PopoutContext;
  /** Re-seat a window with an automatic position. Absent, no window is re-centred. */
  onSettleWindow?: (id: string, x: number, y: number, done: boolean) => void;
}

/** Where a docked Window is drawn. */
export interface DockPlacement {
  /** The Pane's rectangle under its tab bar, in viewport pixels. */
  rect: Rect;
  /** Whether its tab is the one in front. A Window behind another tab is not drawn. */
  shown: boolean;
}

export interface DockContext {
  /** Where a docked Window goes, or null when it floats. */
  placeOf: (id: string) => DockPlacement | null;
  /** A floating Window is being dragged by its title; the pointer is at x, y. */
  dragMove: (id: string, x: number, y: number) => void;
  /**
   * The drag is over. Returns the target it docked at (or went back to), or
   * null when it should simply float where it was let go.
   */
  dragEnd: (commit: boolean) => DockTarget | null;
}

/**
 * Stacking. Docked windows sit at one level; the Layout's tab bars and dividers
 * (drawn by the host) sit just above them, so a divider can be grabbed where it
 * overlaps a window's edge; floating windows sit above both.
 */
export const DOCKED_Z = 1;
export const LAYOUT_CHROME_Z = 2;
const FLOATING_Z = 3;
// A floating window never is bigger than the screen minus WINDOW_MARGIN (8px)
// on each side. `dvh` follows the mobile browser bars.
const FLOATING_CAP = "max-w-[calc(100dvw-16px)] max-h-[calc(100dvh-16px)]";

function childToPreact(child: ChildNode, ctx: RenderContext): VNode {
  if (child.kind === "window") {
    return h(Window, { w: child, ctx, key: child.id }) as VNode;
  }
  return renderNode(child, (c) => childToPreact(c, ctx));
}

export interface WindowChrome {
  containerRef: { current: HTMLDivElement | null };
  onTitlePointerDown: (e: PointerEvent) => void;
  onResizePointerDown: (e: PointerEvent) => void;
}

/**
 * A hand-rolled portal (ADR-0002). The content renders into a host element this
 * component owns, and the host sits under an anchor here — or, while `target`
 * is set, in the popup. Moving the host between them moves DOM; it never
 * unmounts, so custom widgets keep their state on the way out and back. Both
 * the anchor and the host are `display: contents`, so the content lays out as
 * if it were a direct child of the window body.
 */
function Projected({ content, target }: { content: VNode[]; target: HTMLElement | null }): VNode {
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (hostRef.current === null) {
      hostRef.current = document.createElement("div");
      hostRef.current.className = "contents";
    }
    const host = hostRef.current;
    const place = target ?? anchorRef.current;
    if (place !== null && host.parentNode !== place) {
      place.append(host);
    }
    render(h(Fragment, null, ...content), host);
  });
  useLayoutEffect(
    () => () => {
      const host = hostRef.current;
      if (host !== null) {
        render(null, host);
        host.remove();
      }
    },
    [],
  );
  return h("div", { ref: anchorRef, class: "contents" }) as VNode;
}

/**
 * What goes in a window's body: the content, through a Projected. While the
 * window is popped out, the menu bar goes with it, and a note stays behind.
 */
function windowBody(w: WindowNode, ctx: RenderContext, menuBar: VNode | null): VNode[] {
  const target = ctx.popout?.targetOf(w.id) ?? null;
  const children = mapChildren(w.children, (child) => childToPreact(child, ctx));
  if (target === null) {
    return [h(Projected, { content: children, target, key: "content" }) as VNode];
  }
  const menus =
    menuBar === null
      ? []
      : [h("div", { key: "__menus", class: "-mx-3 -mt-3 mb-1" }, menuBar) as VNode];
  return [
    h(Projected, { content: [...menus, ...children], target, key: "content" }) as VNode,
    h(
      "div",
      { key: "note", class: "flex flex-col items-start gap-2 text-sm text-toolbox-muted" },
      "Shown in its own window.",
      h(
        "button",
        {
          type: "button",
          class:
            "bg-toolbox-content border border-toolbox-border-light rounded px-3 py-1.5 text-sm text-toolbox-text hover:bg-[#454443] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focused",
          onClick: () => {
            ctx.popout?.popIn(w.id);
          },
        },
        "Bring it back",
      ),
    ) as VNode,
  ];
}

/** Pop a window out from its own chrome, sized like it is now. */
function popOutFrom(w: WindowNode, ctx: RenderContext, el: HTMLElement | null): void {
  const r = el?.getBoundingClientRect();
  ctx.popout?.popOut(w.id, w.title || w.id, {
    x: r?.x ?? 0,
    y: r?.y ?? 0,
    w: Math.max(r?.width ?? 0, MIN_WINDOW_WIDTH),
    h: Math.max(r?.height ?? 0, MIN_WINDOW_HEIGHT),
  });
}

// Title bar buttons (pop out, close). Fine pointer: 24px wide, the bar is 36px
// tall. Coarse pointer (touch): 40px wide and the full bar height, because the
// bar height is fixed (see TITLE_BAR_HEIGHT) and clips anything taller.
const CHROME_BUTTON =
  "flex h-full w-6 shrink-0 items-center justify-center text-sm leading-none text-toolbox-muted hover:text-toolbox-accent-yellow pointer-coarse:w-10 pointer-coarse:text-lg";

// A floating window. The interaction (drag/resize/focus, and later pop-out)
// lives here as a component so it has a real lifecycle + a container ref; the
// pure markup is built by windowToPreact (kept separate and unit-testable).
export function Window({ w, ctx }: { w: WindowNode; ctx: RenderContext }): VNode {
  // A window that goes away takes its popup with it: a dormant window has
  // nothing to show, and a closed tool has nothing left at all.
  const popoutRef = useRef(ctx.popout);
  popoutRef.current = ctx.popout;
  useEffect(
    () => () => {
      if ((popoutRef.current?.targetOf(w.id) ?? null) !== null) {
        popoutRef.current?.popIn(w.id);
      }
    },
    [w.id],
  );
  const drag = useWindowDrag(w, ctx);
  const onResizePointerDown = useWindowResize(w, ctx, drag.containerRef);
  useAutoPlacement(w, ctx, drag.containerRef);
  return windowToPreact(w, ctx, { ...drag, onResizePointerDown });
}

export function windowToPreact(w: WindowNode, ctx: RenderContext, chrome: WindowChrome): VNode {
  const { slots, activeWindowId, onFocusWindow } = ctx;
  const slot = slots.get(w.id) ?? UNPLACED;
  const isActive = w.id === activeWindowId;
  const docked = ctx.dock?.placeOf(w.id) ?? null;
  if (docked !== null) {
    return dockedWindowToPreact(w, ctx, chrome, docked);
  }
  // The user's size outranks the tool's `ui.window.setWidth`: otherwise a tool
  // that re-declares its width every frame would undo the resize immediately.
  const width = slot.width ?? w.width;
  const height = slot.height ?? undefined;

  const titleBarChildren: VNode[] = [
    h("span", { class: "flex-1 text-xs text-toolbox-muted truncate" }, w.title || w.id) as VNode,
  ];
  const poppedOut = (ctx.popout?.targetOf(w.id) ?? null) !== null;
  if (ctx.popout !== undefined && !poppedOut) {
    titleBarChildren.push(
      h(
        "button",
        {
          type: "button",
          class: CHROME_BUTTON,
          "aria-label": `Pop out ${w.title || w.id}`,
          title: "Pop out into its own window",
          onClick: () => {
            popOutFrom(w, ctx, chrome.containerRef.current);
          },
        },
        "⧉",
      ) as VNode,
    );
  }
  if (w.onClose) {
    titleBarChildren.push(
      h(
        "button",
        {
          type: "button",
          class: CHROME_BUTTON,
          "aria-label": `Close ${w.title || w.id}`,
          onClick: w.onClose,
        },
        "×",
      ) as VNode,
    );
  }

  // A chosen width is authoritative (drop the min-width floor so it's exact);
  // otherwise the window sizes to its content above a sensible minimum.
  // A border and a shadow lift a floating window off whatever is docked below it,
  // which shares its background colour.
  // The cap is a rendering rule only: the stored width and height stay as they
  // are, so the window grows back on a wide screen. It must match WINDOW_MARGIN.
  const containerClass = `fixed ${FLOATING_CAP} ${width === undefined ? "min-w-72" : ""} flex flex-col rounded-lg overflow-hidden border border-toolbox-border shadow-xl ${isActive ? "ring-1 ring-focused" : ""}`;

  const titleBar = h("div", {
    class:
      "flex items-center h-9 bg-toolbox-deepest border-b border-toolbox-border px-3 cursor-move select-none touch-none",
    onPointerDown: chrome.onTitlePointerDown,
    children: titleBarChildren,
  });

  const menuBar = w.menus.length > 0 ? (h(WindowMenuBar, { menus: w.menus }) as VNode) : null;

  const body = h("div", {
    class:
      "flex-1 bg-toolbox-surface p-3 flex flex-col gap-1 min-h-0 overflow-x-hidden overflow-y-auto",
    children: windowBody(w, ctx, menuBar),
  });

  // Sits above the body so it stays grabbable whatever the window contains.
  const resizeHandle = h("div", {
    class: "absolute bottom-0 right-0 z-10 w-4 h-4 cursor-se-resize touch-none",
    onPointerDown: chrome.onResizePointerDown,
    "data-toolbox-resize": w.id,
    "aria-hidden": "true",
  }) as VNode;

  const children = menuBar && !poppedOut ? [titleBar, menuBar, body] : [titleBar, body];

  return h("div", {
    ref: chrome.containerRef,
    class: containerClass,
    style: { left: slot.x, top: slot.y, zIndex: FLOATING_Z + slot.zIndex, width, height } as any,
    "data-toolbox-window": w.id,
    onPointerDown: () => {
      onFocusWindow(w.id);
    },
    children: [...children, resizeHandle],
  }) as VNode;
}

/**
 * A docked window. It stays a `position: fixed` element in its own instance's
 * root, exactly like a floating one, and only takes its rectangle from the
 * Pane. Moving it into the Pane's DOM instead would mean re-parenting a tool's
 * render tree, which per-instance rendering (ADR-0008) exists to avoid.
 *
 * It has no title bar: the Pane's tab is its title, its close button and its
 * handle. And no resize handle: the dividers size it.
 */
function dockedWindowToPreact(
  w: WindowNode,
  ctx: RenderContext,
  chrome: WindowChrome,
  docked: DockPlacement,
): VNode {
  const isActive = w.id === ctx.activeWindowId;
  const poppedOut = (ctx.popout?.targetOf(w.id) ?? null) !== null;
  const menuBar = w.menus.length > 0 ? (h(WindowMenuBar, { menus: w.menus }) as VNode) : null;
  const body = h("div", {
    class: "flex-1 bg-toolbox-surface p-3 flex flex-col gap-1 min-h-0 overflow-auto",
    children: windowBody(w, ctx, menuBar),
  });
  const { x, y, w: width, h: height } = docked.rect;
  return h("div", {
    ref: chrome.containerRef,
    class: `fixed flex flex-col overflow-hidden ${isActive ? "ring-1 ring-inset ring-focused" : ""}`,
    style: {
      left: x,
      top: y,
      width,
      height,
      zIndex: DOCKED_Z,
      display: docked.shown ? undefined : "none",
    } as any,
    "data-toolbox-window": w.id,
    "data-toolbox-docked": "",
    onPointerDown: () => {
      ctx.onFocusWindow(w.id);
    },
    children: menuBar && !poppedOut ? [menuBar, body] : [body],
  }) as VNode;
}
