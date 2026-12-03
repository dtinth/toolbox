import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { type WindowNode } from "../collector.ts";
import { type Slot } from "../runtime.ts";
import { MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH, settledPosition } from "../window-manager.ts";
import { type RenderContext, type WindowChrome } from "./window.tsx";

// What a window falls back to before the window manager has seated it. Never
// stored — it only keeps the first render of a brand-new window from throwing.
export const UNPLACED: Slot = {
  x: 0,
  y: 0,
  zIndex: 0,
  present: true,
  poppedOut: false,
  width: null,
  height: null,
  anchor: null,
};

// Automatic placement. A new window has a Slot `anchor`: the point it is centred
// on. Its content size is not known until it is drawn, and it changes while the
// tool loads, so the window is measured and moved back onto the anchor. This runs
// in a layout effect, before paint, so the window never shows at the wrong place.
// It ends at the first frame of the loaded tool: a window that grows later (a
// file dropped into it) must not move under the person's finger. A drag or a
// resize ends it earlier (the window manager clears the anchor).
export function useAutoPlacement(
  w: WindowNode,
  ctx: RenderContext,
  containerRef: { current: HTMLDivElement | null },
): void {
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const settle = (final: boolean): void => {
    const { slots, onSettleWindow, dock, popout } = ctxRef.current;
    const slot = slots.get(w.id);
    const el = containerRef.current;
    if (slot === undefined || slot.anchor === null || el === null || onSettleWindow === undefined) {
      return;
    }
    if ((dock?.placeOf(w.id) ?? null) !== null || (popout?.targetOf(w.id) ?? null) !== null) {
      return;
    }
    const { width, height } = el.getBoundingClientRect();
    const { x, y } = settledPosition(
      slot.anchor,
      { width, height },
      { width: globalThis.innerWidth, height: globalThis.innerHeight },
    );
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    onSettleWindow(w.id, x, y, final && w.loading !== true);
  };
  // Every render: the loaded tool's first frame ends automatic placement.
  const settleRef = useRef(settle);
  settleRef.current = settle;
  useLayoutEffect(() => {
    settle(true);
  });
  // Between renders: content that sizes itself later (a font, an image).
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (el === null || typeof ResizeObserver === "undefined") {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      settleRef.current(false);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [containerRef]);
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
export function useWindowDrag(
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
export function useWindowResize(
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
