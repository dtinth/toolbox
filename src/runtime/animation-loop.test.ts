import { describe, expect, it } from "vite-plus/test";
import { createAnimationLoop } from "./animation-loop.ts";

function fakeFrames() {
  let next = 1;
  const pending = new Map<number, () => void>();
  return {
    request: (cb: () => void) => {
      const id = next++;
      pending.set(id, cb);
      return id;
    },
    cancel: (id: number) => {
      pending.delete(id);
    },
    pending: () => pending.size,
    step: () => {
      const [id, cb] = [...pending][0];
      pending.delete(id);
      cb();
    },
  };
}

describe("createAnimationLoop", () => {
  it("runs only while there are tick subscribers", () => {
    const frames = fakeFrames();
    let subscribed = false;
    let ticks = 0;
    const loop = createAnimationLoop({
      tick: () => {
        ticks++;
      },
      hasTickSubscribers: () => subscribed,
      requestFrame: frames.request,
      cancelFrame: frames.cancel,
    });
    loop.ensure();
    expect(frames.pending()).toBe(0);
    subscribed = true;
    loop.ensure();
    frames.step();
    expect(ticks).toBe(1);
    expect(frames.pending()).toBe(1);
    subscribed = false;
    frames.step();
    expect(frames.pending()).toBe(0);
  });

  it("keeps going, and can still be restarted, when tick throws", () => {
    const frames = fakeFrames();
    let fail = true;
    let ticks = 0;
    const loop = createAnimationLoop({
      tick: () => {
        ticks++;
        if (fail) {
          throw new Error("tick broke");
        }
      },
      hasTickSubscribers: () => true,
      requestFrame: frames.request,
      cancelFrame: frames.cancel,
      onError: () => {},
    });
    loop.ensure();
    expect(() => {
      frames.step();
    }).not.toThrow();
    expect(frames.pending()).toBe(1);
    fail = false;
    frames.step();
    expect(ticks).toBe(2);
    expect(frames.pending()).toBe(1);
  });

  it("stop cancels the pending frame", () => {
    const frames = fakeFrames();
    const loop = createAnimationLoop({
      tick: () => {},
      hasTickSubscribers: () => true,
      requestFrame: frames.request,
      cancelFrame: frames.cancel,
    });
    loop.ensure();
    loop.stop();
    expect(frames.pending()).toBe(0);
  });
});
