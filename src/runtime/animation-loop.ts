export interface AnimationLoopOptions {
  tick: () => void;
  hasTickSubscribers: () => boolean;
  requestFrame?: (cb: () => void) => number;
  cancelFrame?: (id: number) => void;
  /** Where a throw from `tick` goes. Defaults to `console.error`. */
  onError?: (error: unknown) => void;
}

export interface AnimationLoop {
  /** Start the loop if it is idle and someone is ticking. Safe to call often. */
  ensure: () => void;
  stop: () => void;
}

/**
 * The animation loop shared by every host: runs only while a tool has a tick
 * subscriber, so an idle toolbox does no per-frame work. Whatever `tick` does,
 * the next frame is still scheduled (or the loop marked idle), so the loop can
 * never be left looking alive while dead.
 */
export function createAnimationLoop({
  tick,
  hasTickSubscribers,
  requestFrame = (cb) => requestAnimationFrame(cb),
  cancelFrame = (id) => {
    cancelAnimationFrame(id);
  },
  onError = (error) => {
    console.error("Animation tick failed:", error);
  },
}: AnimationLoopOptions): AnimationLoop {
  let frameId: number | null = null;
  const loop = () => {
    try {
      tick();
    } catch (error) {
      onError(error);
    } finally {
      frameId = hasTickSubscribers() ? requestFrame(loop) : null;
    }
  };
  return {
    ensure() {
      if (frameId === null && hasTickSubscribers()) {
        frameId = requestFrame(loop);
      }
    },
    stop() {
      if (frameId !== null) {
        cancelFrame(frameId);
        frameId = null;
      }
    },
  };
}
