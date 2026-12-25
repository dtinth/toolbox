// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { mount, type Mounted } from "../../src/test/mount.tsx";
import base64 from "./index.ts";

// Not a real key. The line endings are CRLF on purpose.
const PEM = "-----BEGIN FAKE KEY-----\r\nnot a key\r\n-----END FAKE KEY-----\r\n";
// Made with `base64 -w0`.
const PEM_BASE64 =
  "LS0tLS1CRUdJTiBGQUtFIEtFWS0tLS0tDQpub3QgYSBrZXkNCi0tLS0tRU5EIEZBS0UgS0VZLS0tLS0NCg==";

let m: Mounted;
const copied: string[] = [];

const boxes = () => [...m.container.querySelectorAll<HTMLElement>("[data-toolbox-file]")];
const textField = () => m.container.querySelector("textarea");
// Paste a file into the first box, through its open menu.
const giveFile = async (file: File) => {
  await m.click(boxes()[0].querySelector("button")!);
  const data = new DataTransfer();
  data.items.add(file);
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", { value: data });
  document.querySelector('[role="combobox"]')!.dispatchEvent(paste);
  await m.settle();
};

describe("Base64 tool", () => {
  beforeEach(async () => {
    copied.length = 0;
    localStorage.clear();
    Object.defineProperty(globalThis.navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          copied.push(text);
          await Promise.resolve();
        },
      },
    });
    m = mount({ tools: { base64 } });
    await m.launch("base64");
  });

  afterEach(() => {
    m.unmount();
    vi.restoreAllMocks();
  });

  it("encodes a file byte for byte and copies it as one line", async () => {
    await giveFile(new File([PEM], "app.pem"));
    expect(boxes()[1].textContent).toContain("app.pem.b64");
    await m.click(m.getByRole("button", "Copy base64"));
    expect(copied).toStrictEqual([PEM_BASE64]);
  });

  it("encodes typed text, then decodes it back", async () => {
    await m.type(textField()!, "สวัสดี");
    await m.click(m.getByRole("button", "Copy base64"));
    await m.click(m.getByRole("radio", "Decode"));
    await m.type(textField()!, copied[0]);
    await m.click(m.getByRole("button", "Copy text"));
    expect(copied).toStrictEqual(["4Liq4Lin4Lix4Liq4LiU4Li1", "สวัสดี"]);
  });

  it("offers no text copy for decoded bytes that are not text", async () => {
    await m.click(m.getByRole("radio", "Decode"));
    await m.type(textField()!, "AAEC/w==");
    expect(boxes()[1].textContent).toContain("decoded.bin");
    expect(m.queryByRole("button", "Copy text")).toBeNull();
  });

  it("says when the input is not base64, and has no result then", async () => {
    await m.click(m.getByRole("radio", "Decode"));
    await m.type(textField()!, "hello!");
    expect(m.text()).toContain("This is not base64");
    expect(m.queryByRole("button", "Copy text")).toBeNull();
    expect(boxes()[1].textContent).toContain("appears here");
  });

  // Decision: the input can be a private key, so the tool keeps it in memory
  // only. See the comment in index.ts before you change this test.
  it("does not save, send or log what it is given", async () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      vi.spyOn(console, level),
    );
    const address = location.href;
    await giveFile(new File([PEM], "app.pem"));
    await m.click(m.getByRole("button", "Copy base64"));
    await m.click(m.getByRole("radio", "Decode"));
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
    expect(location.href).toBe(address);
    expect(fetched).not.toHaveBeenCalled();
    for (const log of logs) {
      expect(log).not.toHaveBeenCalled();
    }
  });
});
