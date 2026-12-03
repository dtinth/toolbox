import { Fragment, h, type VNode } from "preact";
import { type WindowNode } from "./collector.ts";
import { type Slot } from "./runtime.ts";
import { type PopoutContext } from "./popout.ts";
import { Window, type DockContext, type RenderContext } from "./renderer/window.tsx";

export { CustomWidget, WidgetBoundary, renderNode } from "./renderer/nodes.tsx";
export {
  DOCKED_Z,
  LAYOUT_CHROME_Z,
  windowToPreact,
  type DockContext,
  type DockPlacement,
  type RenderContext,
} from "./renderer/window.tsx";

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
  onSettleWindow?: (id: string, x: number, y: number, done: boolean) => void,
): VNode {
  const ctx: RenderContext = {
    slots,
    activeWindowId,
    onFocusWindow,
    onMoveWindow,
    onResizeWindow,
    dock,
    popout,
    onSettleWindow,
  };
  return h(Fragment, null, ...windows.map((w) => h(Window, { w, ctx, key: w.id }))) as VNode;
}
