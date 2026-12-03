import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vite-plus/test";
import { loadManifest } from "./manifest.ts";

describe("manifest", () => {
  it("parses a manifest with tools", async () => {
    const json = JSON.stringify({
      tools: [
        { id: "hello", name: "Hello" },
        { id: "counter", name: "Counter", icon: "/tools/counter/icon.svg" },
      ],
    });
    const manifest = await loadManifest(() => Promise.resolve(json));
    expect(manifest.tools).toHaveLength(2);
    // loadManifest normalizes the optional fields, so the entry always carries
    // `icon`/`description` keys (undefined when absent) — toStrictEqual checks them.
    expect(manifest.tools[0]).toStrictEqual({
      id: "hello",
      name: "Hello",
      icon: undefined,
      description: undefined,
    });
    expect(manifest.tools[1].icon).toBe("/tools/counter/icon.svg");
  });

  it("keeps `accepts` when it is a list of MIME patterns", async () => {
    const json = JSON.stringify({
      tools: [{ id: "a", name: "A", accepts: ["image/*", "application/pdf", "*/*"] }],
    });
    const manifest = await loadManifest(() => Promise.resolve(json));
    expect(manifest.tools[0].accepts).toStrictEqual(["image/*", "application/pdf", "*/*"]);
  });

  it.each([["image/*"], [[1]], [["image"]], [["*/png"]], [["image/ *"]], [[""]]])(
    "rejects an `accepts` of the wrong shape: %j",
    async (accepts) => {
      const json = JSON.stringify({ tools: [{ id: "a", name: "A", accepts }] });
      await expect(loadManifest(() => Promise.resolve(json))).rejects.toThrow(/accepts/u);
    },
  );

  it("is the same list in public/tools.json and tools/index.json", async () => {
    const [published, source] = await Promise.all(
      ["../../public/tools.json", "../../tools/index.json"].map((path) =>
        readFile(new URL(path, import.meta.url), "utf8"),
      ),
    );
    expect(published).toBe(source);
  });
});
