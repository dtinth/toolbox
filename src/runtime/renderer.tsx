import { Component, Fragment, h, render, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { autoUpdate, computePosition, flip, offset, shift } from "@floating-ui/dom";
import { type ChildNode, type MenuNode, type Node, type WindowNode } from "./collector.ts";
import { type Slot } from "./runtime.ts";
import { MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH } from "./window-manager.ts";
import { type DockTarget, type Rect } from "./docking.ts";
import { type PopoutContext } from "./popout.ts";
import { fileToPreact } from "./renderer/file-input.tsx";

// What a window falls back to before the window manager has seated it. Never
// stored — it only keeps the first render of a brand-new window from throwing.
const UNPLACED: Slot = {
  x: 0,
  y: 0,
  zIndex: 0,
  present: true,
  poppedOut: false,
  width: null,
  height: null,
};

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

/**
 * Pure node renderer: converts a single leaf/row Node to a VNode.
 * Has no dependency on window-chrome concerns.
 * The `renderChild` callback handles nested children (e.g. inside `row`),
 * so the caller controls how child ChildNodes are resolved.
 */
export function renderNode(node: Node, renderChild: (child: ChildNode) => VNode): VNode {
  switch (node.kind) {
    case "label": {
      return h("div", null, node.text) as VNode;
    }
    case "button": {
      return h(
        "button",
        {
          class:
            "bg-toolbox-content border border-toolbox-border-light rounded px-3 py-1.5 text-sm text-toolbox-text hover:bg-[#454443] active:bg-toolbox-deepest transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focused",
          onClick: node.onClick,
        },
        node.label,
      ) as VNode;
    }
    case "row": {
      return h(
        "div",
        { class: "flex flex-row items-center gap-2" },
        ...mapChildren(node.children, renderChild),
      ) as VNode;
    }
    case "textInput": {
      return h("input", {
        type: "text",
        value: node.value,
        placeholder: node.placeholder,
        onInput: (e: Event) => {
          const target = e.currentTarget as HTMLInputElement;
          node.onChange?.(target.value);
        },
        class:
          "bg-toolbox-deepest border border-toolbox-border rounded px-2 py-1 text-sm text-toolbox-text placeholder-toolbox-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focused",
      }) as VNode;
    }
    case "textarea": {
      return h("textarea", {
        value: node.value,
        placeholder: node.placeholder,
        rows: node.rows ?? 6,
        onInput: (e: Event) => {
          const target = e.currentTarget as HTMLTextAreaElement;
          node.onChange?.(target.value);
        },
        class:
          "bg-toolbox-deepest border border-toolbox-border rounded px-2 py-1 text-sm text-toolbox-text placeholder-toolbox-muted font-mono w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focused",
      }) as VNode;
    }
    case "checkbox": {
      return h(
        "label",
        {
          class: `flex flex-row items-center gap-2 select-none text-toolbox-text text-sm ${
            node.disabled === true ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
          }`,
        },
        h("input", {
          type: "checkbox",
          checked: node.checked,
          disabled: node.disabled,
          class: "accent-toolbox-accent",
          onChange: (e: Event) => {
            const checked = (e.currentTarget as HTMLInputElement).checked;
            node.onChange?.(checked);
          },
        }),
        h("span", null, node.label),
      ) as VNode;
    }
    case "segmented": {
      return h(
        "div",
        {
          role: "radiogroup",
          class:
            "inline-flex flex-row gap-1 p-1 rounded-md bg-toolbox-deepest border border-toolbox-border",
        },
        ...node.options.map((opt) => {
          const selected = opt.value === node.value;
          return h(
            "button",
            {
              type: "button",
              role: "radio",
              "aria-checked": selected ? "true" : "false",
              class: `px-3 py-1 text-sm rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focused ${
                selected
                  ? "bg-toolbox-accent text-toolbox-deepest font-medium"
                  : "text-toolbox-text hover:bg-toolbox-content"
              }`,
              onClick: () => {
                if (!selected) {
                  node.onChange?.(opt.value);
                }
              },
            },
            opt.label,
          );
        }),
      ) as VNode;
    }
    case "spinner": {
      return h("div", {
        class: "flex items-center justify-center py-6",
        "data-toolbox-spinner": "",
        children: h("span", {
          class:
            "inline-block w-5 h-5 border-2 border-toolbox-accent border-t-transparent rounded-full animate-spin",
        }),
      }) as VNode;
    }
    case "file": {
      return fileToPreact(node);
    }
    case "copyableText": {
      return h(CopyableText, { node }) as VNode;
    }
    case "custom": {
      return h(WidgetBoundary, { render: node.render }) as VNode;
    }
    case "identityGroup": {
      // A collector marker, stripped by mapChildren before it ever reaches here;
      // present only for switch exhaustiveness.
      throw new Error("identityGroup is a collector marker, not a renderable node");
    }
  }
  // Unreachable: node.kind is exhaustively handled above.
  throw new Error(`Unhandled node kind: ${(node as { kind: string }).kind}`);
}

// A Custom widget (ADR-0007): a stable component wrapper so the tool's live
// Preact subtree — its signal subscriptions and any internal hook state —
// survives redraws as long as its (group, position) key is stable. Reading a
// signal inside render() auto-subscribes this component (@preact/signals), so a
// signal write repaints just this widget, without re-running onRender.
export function CustomWidget({ render: renderWidget }: { render: () => unknown }): VNode {
  return renderWidget() as VNode;
}

interface WidgetBoundaryState {
  render: (() => unknown) | null;
  error: { message: string } | null;
}

// Contains a throw from one Custom widget's render (on mount or on a later
// signal-driven repaint) to that widget: the rest of its Window, its tool and
// every other tool carry on. The tool's next frame supplies a fresh closure, and
// a new closure is the cue to try the widget again. The error is logged once per
// failure, not on every repaint of the fallback.
export class WidgetBoundary extends Component<{ render: () => unknown }, WidgetBoundaryState> {
  private lastLogged: string | null = null;

  constructor(props: { render: () => unknown }) {
    super(props);
    this.state = { render: null, error: null };
  }

  static getDerivedStateFromProps(
    props: { render: () => unknown },
    state: WidgetBoundaryState,
  ): Partial<WidgetBoundaryState> | null {
    return props.render === state.render ? null : { render: props.render, error: null };
  }

  static getDerivedStateFromError(error: unknown): Partial<WidgetBoundaryState> {
    return { error: { message: error instanceof Error ? error.message : String(error) } };
  }

  componentDidCatch(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    if (this.lastLogged !== message) {
      console.error("A custom widget crashed while rendering:", error);
    }
    this.lastLogged = message;
  }

  componentDidUpdate(): void {
    if (this.state.error === null) {
      this.lastLogged = null;
    }
  }

  render(): VNode {
    const { error } = this.state;
    if (error === null) {
      return h(CustomWidget, { render: this.props.render }) as VNode;
    }
    return h(
      "div",
      { role: "alert", class: "text-xs text-red-600" },
      `This widget hit an error: ${error.message}`,
    ) as VNode;
  }
}

/**
 * Map a container's children to keyed VNodes. A node's identity is
 * `(group, position)`: an `identityGroup` marker resets the position cursor (and
 * takes the next ordinal group when anonymous), so a stable region keeps its keys
 * — and any custom widget's mount — across redraws even as a variable region
 * above it changes shape.
 */
function mapChildren(children: ChildNode[], renderOne: (child: ChildNode) => VNode): VNode[] {
  let group = "1";
  let pos = 0;
  let anon = 1;
  const out: VNode[] = [];
  for (const child of children) {
    if (child.kind === "identityGroup") {
      group = child.group ?? String(++anon);
      pos = 0;
      continue;
    }
    const vnode = renderOne(child);
    vnode.key = `${group}:${pos}`;
    pos++;
    out.push(vnode);
  }
  return out;
}

function CopyableText({ node }: { node: Extract<Node, { kind: "copyableText" }> }): VNode {
  const [copied, setCopied] = useState(false);
  const textRef = useRef(node.text);
  textRef.current = node.text;

  return h(
    "div",
    {
      draggable: true,
      title: "Click to copy · drag to export",
      class:
        "border border-toolbox-border rounded px-3 py-2 bg-toolbox-deepest flex items-center gap-2 cursor-pointer select-none",
      onClick: () => {
        void (async () => {
          try {
            await navigator.clipboard.writeText(textRef.current);
            setCopied(true);
            setTimeout(() => {
              setCopied(false);
            }, 1200);
          } catch {
            // clipboard write denied / unsupported — no-op
          }
        })();
      },
      onDragStart: (e: DragEvent) => {
        if (e.dataTransfer) {
          e.dataTransfer.setData("text/plain", textRef.current);
          e.dataTransfer.effectAllowed = "copy";
        }
      },
    },
    h("span", { class: "flex-1 min-w-0 truncate font-mono text-sm text-toolbox-text" }, node.text),
    h("span", { class: "text-xs text-toolbox-muted shrink-0" }, copied ? "Copied" : "⧉"),
  ) as VNode;
}

function MenuBarItem({ menu }: { menu: MenuNode }): VNode {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  // Keep the latest menu in a ref so that the effect (keyed only on `open`) reads
  // fresh items without tearing the dropdown down on every re-render.
  const menuRef = useRef(menu);
  menuRef.current = menu;

  useEffect(() => {
    const anchor = anchorRef.current;
    if (!open || !anchor) {
      return undefined;
    }

    // The anchor's own document: a popped-out window's menu opens in its popup.
    const doc = anchor.ownerDocument;
    const host = doc.createElement("div");
    host.dataset.toolboxChrome = "";
    doc.body.append(host);

    const renderDropdown = () => {
      const items = menuRef.current.items.map((item) => {
        if (item.kind === "menuSeparator") {
          return h("div", { class: "my-1 border-t border-toolbox-border" }) as VNode;
        }
        return h(
          "button",
          {
            type: "button",
            class:
              "text-left px-3 py-1.5 text-sm text-toolbox-text hover:bg-toolbox-content whitespace-nowrap",
            onClick: () => {
              setOpen(false);
              item.onClick?.();
            },
          },
          item.label,
        ) as VNode;
      });
      render(
        h(
          "div",
          {
            class:
              "fixed left-0 top-0 z-50 min-w-44 bg-toolbox-surface border border-toolbox-border rounded shadow-xl flex flex-col py-1",
            onClick: (e: Event) => {
              e.stopPropagation();
            },
          },
          items,
        ),
        host,
      );
    };

    renderDropdown();

    const pop = host.firstElementChild as HTMLElement;
    const stop = autoUpdate(
      anchor,
      pop,
      () => {
        void (async () => {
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

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as globalThis.Node;
      if (!host.contains(target) && !anchor.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    doc.addEventListener("pointerdown", onPointerDown, true);
    doc.addEventListener("keydown", onKey);

    return () => {
      stop();
      doc.removeEventListener("pointerdown", onPointerDown, true);
      doc.removeEventListener("keydown", onKey);
      render(null, host);
      host.remove();
    };
  }, [open]);

  return h(
    "button",
    {
      ref: anchorRef,
      type: "button",
      class: "px-2 py-0.5 text-xs text-toolbox-text rounded hover:bg-toolbox-content",
      onClick: () => {
        setOpen((o) => !o);
      },
    },
    menu.label,
  ) as VNode;
}

function WindowMenuBar({ menus }: { menus: MenuNode[] }): VNode {
  return h(
    "div",
    {
      class:
        "flex items-center gap-1 px-2 h-8 bg-toolbox-deepest border-b border-toolbox-border select-none",
    },
    menus.map((menu) => h(MenuBarItem, { menu, key: menu.label })),
  ) as VNode;
}

function childToPreact(child: ChildNode, ctx: RenderContext): VNode {
  if (child.kind === "window") {
    return h(Window, { w: child, ctx, key: child.id }) as VNode;
  }
  return renderNode(child, (c) => childToPreact(c, ctx));
}

interface WindowChrome {
  containerRef: { current: HTMLDivElement | null };
  onTitlePointerDown: (e: PointerEvent) => void;
  onResizePointerDown: (e: PointerEvent) => void;
}

// Title-bar drag. During the drag the window is moved with a compositor-only
// `transform` (no per-frame layout / collector re-run, and re-renders never
// clobber it because `transform` isn't part of the vnode style). On release the
// offset is baked into `left`/`top` atomically — so a static (non-ticking) tool
// that never re-renders doesn't snap back.
//
// Tracking is done with `window` listeners rather than `setPointerCapture`:
// explicit capture interacts badly with touch (a fast flick makes the browser
// fire `pointercancel`, which would abort the drag the moment the finger moves
// off the handle). The pointer is implicitly captured by the handle for touch,
// and `window` sees every in-viewport move regardless, so the window follows the
// cursor/finger anywhere. `touch-action: none` on the handle keeps the browser
// from claiming the gesture for scrolling, and `user-select: none` on the root
// (plus preventDefault) suppresses the body text-selection that, repainted over
// the re-rendering DOM, is the other source of jank. The listeners self-remove
// on release; the unmount cleanup covers a window that closes mid-drag.
function useWindowDrag(
  w: WindowNode,
  ctx: RenderContext,
): Omit<WindowChrome, "onResizePointerDown"> {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanupRef.current?.(), []);

  const onTitlePointerDown = (e: PointerEvent) => {
    // Primary button / touch / pen only; let title-bar controls (e.g. the ×
    // close button) handle their own clicks instead of starting a drag.
    if (e.button !== 0) {
      return;
    }
    if ((e.target as HTMLElement).closest("button")) {
      return;
    }

    e.preventDefault();
    ctx.onFocusWindow(w.id);
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const state = ctx.slots.get(w.id) ?? UNPLACED;
    const startX = e.clientX;
    const startY = e.clientY;
    const startLeft = state.x;
    const startTop = state.y;
    let dx = 0;
    let dy = 0;

    const prevUserSelect = document.documentElement.style.userSelect;
    document.documentElement.style.userSelect = "none";

    const onPointerMove = (ev: PointerEvent) => {
      dx = ev.clientX - startX;
      dy = ev.clientY - startY;
      container.style.transform = `translate(${dx}px, ${dy}px)`;
      ctx.dock?.dragMove(w.id, ev.clientX, ev.clientY);
    };
    const cleanup = () => {
      globalThis.removeEventListener("pointermove", onPointerMove);
      globalThis.removeEventListener("pointerup", onPointerUp);
      globalThis.removeEventListener("pointercancel", onPointerUp);
      globalThis.removeEventListener("keydown", onKeyDown, true);
      document.documentElement.style.userSelect = prevUserSelect;
      cleanupRef.current = null;
    };
    const onPointerUp = () => {
      cleanup();
      container.style.transform = "";
      // Let go on a compass button: the window docks, and the next render
      // gives it the Pane's rectangle. Its floating seat stays as it was.
      const landed = ctx.dock?.dragEnd(true) ?? null;
      if (landed !== null) {
        return;
      }
      // Bake the transform offset into left/top in one shot, then commit to the
      // window manager so future re-renders agree with the DOM.
      const finalLeft = startLeft + dx;
      const finalTop = startTop + dy;
      container.style.left = `${finalLeft}px`;
      container.style.top = `${finalTop}px`;
      ctx.onMoveWindow(w.id, finalLeft, finalTop);
    };
    // Escape puts the window back where the drag began, and docks nothing.
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") {
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      cleanup();
      container.style.transform = "";
      ctx.dock?.dragEnd(false);
    };

    globalThis.addEventListener("pointermove", onPointerMove);
    globalThis.addEventListener("pointerup", onPointerUp);
    globalThis.addEventListener("pointercancel", onPointerUp);
    globalThis.addEventListener("keydown", onKeyDown, true);
    cleanupRef.current = cleanup;
  };

  return { containerRef, onTitlePointerDown };
}

// Corner-handle resize. Unlike the drag, size cannot be faked with a
// compositor-only transform — that would scale the content rather than reflow
// it — so the width/height are written straight onto the element during the
// gesture and committed to the window manager on release. Same `window`
// listener treatment as the drag, and for the same touch reasons.
function useWindowResize(
  w: WindowNode,
  ctx: RenderContext,
  containerRef: { current: HTMLDivElement | null },
): (e: PointerEvent) => void {
  const cleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanupRef.current?.(), []);

  return (e: PointerEvent) => {
    if (e.button !== 0) {
      return;
    }
    e.preventDefault();
    // Stop the container's own pointerdown from also running: focusing is
    // wanted, starting a drag is not.
    e.stopPropagation();
    ctx.onFocusWindow(w.id);
    const container = containerRef.current;
    if (!container) {
      return;
    }

    // Start from what is actually on screen, so the first pixel of the drag
    // doesn't jump a content-sized window to some other size.
    const rect = container.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    let width = rect.width;
    let height = rect.height;

    const prevUserSelect = document.documentElement.style.userSelect;
    document.documentElement.style.userSelect = "none";

    const onPointerMove = (ev: PointerEvent) => {
      width = Math.max(MIN_WINDOW_WIDTH, rect.width + (ev.clientX - startX));
      height = Math.max(MIN_WINDOW_HEIGHT, rect.height + (ev.clientY - startY));
      container.style.width = `${width}px`;
      container.style.height = `${height}px`;
    };
    const cleanup = () => {
      globalThis.removeEventListener("pointermove", onPointerMove);
      globalThis.removeEventListener("pointerup", onPointerUp);
      globalThis.removeEventListener("pointercancel", onPointerUp);
      document.documentElement.style.userSelect = prevUserSelect;
      cleanupRef.current = null;
    };
    const onPointerUp = () => {
      cleanup();
      ctx.onResizeWindow(w.id, width, height);
    };

    globalThis.addEventListener("pointermove", onPointerMove);
    globalThis.addEventListener("pointerup", onPointerUp);
    globalThis.addEventListener("pointercancel", onPointerUp);
    cleanupRef.current = cleanup;
  };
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

// A floating window. The interaction (drag/resize/focus, and later pop-out)
// lives here as a component so it has a real lifecycle + a container ref; the
// pure markup is built by windowToPreact (kept separate and unit-testable).
function Window({ w, ctx }: { w: WindowNode; ctx: RenderContext }): VNode {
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
          class: "text-toolbox-muted hover:text-toolbox-accent-yellow text-sm leading-none px-1",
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
          class: "text-toolbox-muted hover:text-toolbox-accent-yellow text-sm leading-none px-1",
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
  const containerClass = `fixed ${width === undefined ? "min-w-72" : ""} flex flex-col rounded-lg overflow-hidden border border-toolbox-border shadow-xl ${isActive ? "ring-1 ring-focused" : ""}`;

  const titleBar = h("div", {
    class:
      "flex items-center h-9 bg-toolbox-deepest border-b border-toolbox-border px-3 cursor-move select-none touch-none",
    onPointerDown: chrome.onTitlePointerDown,
    children: titleBarChildren,
  });

  const menuBar = w.menus.length > 0 ? (h(WindowMenuBar, { menus: w.menus }) as VNode) : null;

  const body = h("div", {
    class: "flex-1 bg-toolbox-surface p-3 flex flex-col gap-1 min-h-0",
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

/**
 * Render one instance's windows for its own Preact root (ADR-0008): a fragment
 * of Windows with no wrapper. The host mounts it into a zero-size per-instance
 * container, and each Window is itself `position: fixed`, so containers never
 * overlap or capture pointer events, and z-order stays pure CSS across instances.
 */
export function toPreact(
  windows: WindowNode[],
  slots: ReadonlyMap<string, Slot>,
  activeWindowId: string | null,
  onFocusWindow: (id: string) => void,
  onMoveWindow: (id: string, x: number, y: number) => void,
  onResizeWindow: (id: string, width: number, height: number) => void,
  dock?: DockContext,
  popout?: PopoutContext,
): VNode {
  const ctx: RenderContext = {
    slots,
    activeWindowId,
    onFocusWindow,
    onMoveWindow,
    onResizeWindow,
    dock,
    popout,
  };
  return h(Fragment, null, ...windows.map((w) => h(Window, { w, ctx, key: w.id }))) as VNode;
}
