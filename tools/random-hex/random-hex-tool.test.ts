// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { mount, type Mounted } from "../../src/test/mount.tsx";
import randomHexTool from "./index.ts";

let m: Mounted;
let clipboardWorks = true;
const copied: string[] = [];

const shown = () => m.container.querySelector("output")?.textContent ?? "";

describe("Random hex tool", () => {
  beforeEach(async () => {
    copied.length = 0;
    clipboardWorks = true;
    localStorage.clear();
    sessionStorage.clear();
    Object.defineProperty(globalThis.navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          await Promise.resolve();
          if (!clipboardWorks) {
            throw new Error("denied");
          }
          copied.push(text);
        },
      },
    });
    m = mount({ tools: { "random-hex": randomHexTool } });
    await m.launch("random-hex");
  });

  afterEach(() => {
    m.unmount();
    vi.restoreAllMocks();
  });

  it("starts with 32 random bytes and copies exactly what it shows", async () => {
    expect(shown()).toMatch(/^[0-9a-f]{64}$/u);
    await m.click(m.getByRole("button", "Copy"));
    expect(copied).toStrictEqual([shown()]);
  });

  it("makes a new one on demand", async () => {
    const before = shown();
    await m.click(m.getByRole("button", "New"));
    expect(shown()).toMatch(/^[0-9a-f]{64}$/u);
    expect(shown()).not.toBe(before);
  });

  it("makes one of the chosen size", async () => {
    await m.click(m.getByRole("radio", "16"));
    expect(shown()).toMatch(/^[0-9a-f]{32}$/u);
    expect(m.text()).toContain("32 characters");
    await m.click(m.getByRole("button", "New"));
    expect(shown()).toMatch(/^[0-9a-f]{32}$/u);
  });

  it("says so when the browser does not allow the copy", async () => {
    clipboardWorks = false;
    await m.click(m.getByRole("button", "Copy"));
    expect(m.text()).toContain("Could not copy");
    expect(copied).toStrictEqual([]);
  });

  // Decision: the result can be used as a secret, so the tool keeps it in
  // memory only. See the comment in index.ts before you change this test.
  it("does not save, send or log the result", async () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      vi.spyOn(console, level),
    );
    const address = location.href;
    await m.click(m.getByRole("button", "New"));
    await m.click(m.getByRole("button", "Copy"));
    await m.click(m.getByRole("radio", "64"));
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
    expect(location.href).toBe(address);
    expect(fetched).not.toHaveBeenCalled();
    for (const log of logs) {
      expect(log).not.toHaveBeenCalled();
    }
  });
});
