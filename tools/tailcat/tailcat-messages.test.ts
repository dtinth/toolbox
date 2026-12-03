import { describe, expect, it } from "vite-plus/test";
import {
  PendingRequests,
  parseDialValue,
  parseListenValue,
  parseReadValue,
  parseSandboxEvent,
} from "./tailcat-messages.ts";

const ADDR = "tcpGFwWCBn2HTi28KnSB5KzTqgAeB5TtBYe9bGu1fNjTM8HYk-VmFrWCCnxmfjstGHDn4cy9rKriet9";

describe("parseSandboxEvent", () => {
  it("accepts good replies", () => {
    expect(parseSandboxEvent({ t: "res", id: 1, ok: true, value: 5 })).toStrictEqual({
      t: "res",
      id: 1,
      ok: true,
      value: 5,
    });
    expect(parseSandboxEvent({ t: "res", id: 2, ok: false, error: "boom" })).toStrictEqual({
      t: "res",
      id: 2,
      ok: false,
      error: "boom",
    });
  });

  it("accepts progress and clamps it", () => {
    expect(parseSandboxEvent({ t: "progress", fraction: 7, message: "x" })).toStrictEqual({
      t: "progress",
      fraction: 1,
      message: "x",
    });
    expect(parseSandboxEvent({ t: "progress", fraction: Number.NaN, message: "x" })).toMatchObject({
      fraction: 0,
    });
  });

  it("accepts connection events", () => {
    expect(parseSandboxEvent({ t: "conn", listenerId: 1, connId: 2 })).toStrictEqual({
      t: "conn",
      listenerId: 1,
      connId: 2,
    });
  });

  it("rejects anything else", () => {
    for (const bad of [
      null,
      "x",
      42,
      {},
      { t: "res" },
      { t: "res", id: 0, ok: true },
      { t: "res", id: 1.5, ok: true },
      { t: "res", id: 1, ok: false },
      { t: "res", id: 1, ok: false, error: 5 },
      { t: "progress", fraction: "1", message: "x" },
      { t: "conn", listenerId: 1 },
      { t: "conn", listenerId: -1, connId: 1 },
      { t: "other" },
    ]) {
      expect(parseSandboxEvent(bad)).toBeNull();
    }
  });

  it("cuts long error text", () => {
    const ev = parseSandboxEvent({ t: "res", id: 1, ok: false, error: "e".repeat(5000) });
    expect(ev).toMatchObject({ error: "e".repeat(500) });
  });
});

describe("value parsers", () => {
  it("checks listen values", () => {
    expect(parseListenValue({ listenerId: 1, addr: ADDR })).toStrictEqual({
      listenerId: 1,
      addr: ADDR,
    });
    expect(parseListenValue({ listenerId: 1, addr: "hello there" })).toBeNull();
    expect(parseListenValue({ listenerId: 1, addr: `${ADDR} extra` })).toBeNull();
    expect(parseListenValue(null)).toBeNull();
  });

  it("checks dial values", () => {
    expect(parseDialValue({ connId: 3 })).toStrictEqual({ connId: 3 });
    expect(parseDialValue({ connId: "3" })).toBeNull();
    expect(parseDialValue(undefined)).toBeNull();
  });

  it("checks read values", () => {
    const buf = new ArrayBuffer(4);
    expect(parseReadValue({ data: buf })).toStrictEqual({ data: buf });
    expect(parseReadValue({ data: null })).toStrictEqual({ data: null });
    expect(parseReadValue({ data: [1, 2] })).toBeNull();
    expect(parseReadValue({})).toBeNull();
  });
});

describe("PendingRequests", () => {
  it("matches replies to requests by id", async () => {
    const p = new PendingRequests();
    const a = p.create();
    const b = p.create();
    expect(a.id).not.toBe(b.id);
    expect(p.settle({ t: "res", id: b.id, ok: true, value: "B" })).toBeTruthy();
    expect(p.settle({ t: "res", id: a.id, ok: true, value: "A" })).toBeTruthy();
    await expect(a.promise).resolves.toBe("A");
    await expect(b.promise).resolves.toBe("B");
    expect(p.size).toBe(0);
  });

  it("rejects on an error reply", async () => {
    const p = new PendingRequests();
    const a = p.create();
    p.settle({ t: "res", id: a.id, ok: false, error: "nope" });
    await expect(a.promise).rejects.toThrow("nope");
  });

  it("ignores unknown and repeated ids", () => {
    const p = new PendingRequests();
    const a = p.create();
    expect(p.settle({ t: "res", id: 99, ok: true, value: 1 })).toBeFalsy();
    expect(p.settle({ t: "res", id: a.id, ok: true, value: 1 })).toBeTruthy();
    expect(p.settle({ t: "res", id: a.id, ok: true, value: 1 })).toBeFalsy();
  });

  it("rejects everything on rejectAll", async () => {
    const p = new PendingRequests();
    const a = p.create();
    const b = p.create();
    p.rejectAll(new Error("gone"));
    await expect(a.promise).rejects.toThrow("gone");
    await expect(b.promise).rejects.toThrow("gone");
    expect(p.size).toBe(0);
  });
});
