import { describe, expect, it, vi } from "vite-plus/test";
import { fileActions, type FileNode } from "./file-actions.ts";

const textFile = new File(["hello"], "note.txt", { type: "text/plain" });
const zipFile = new File(["x"], "data.zip", { type: "application/zip" });

function node(over: Partial<FileNode> = {}): FileNode {
  return { kind: "file", file: null, resolve: () => {}, ...over };
}

// A stand-in for the page: only `navigator` matters to the actions.
function env(navigator: Record<string, unknown> = {}) {
  return { doc: { defaultView: { navigator } } as unknown as Document };
}

const sendTargets = () => [
  { id: "a", label: "Send to A", run: () => {} },
  { id: "new:b", label: "Open in new B", run: () => {} },
];

const ids = (n: FileNode, e = env()) => fileActions(n, e).map((a) => a.id);

describe("fileActions", () => {
  it("offers only intake for an empty editable box", () => {
    expect(ids(node())).toStrictEqual(["choose", "paste"]);
  });

  it("offers intake, export and clear for an editable box with a text file", () => {
    const actions = fileActions(node({ file: textFile, clear: () => {} }), env());
    expect(actions.map((a) => [a.id, a.group])).toStrictEqual([
      ["choose", "in"],
      ["paste", "in"],
      ["open", "out"],
      ["copy", "out"],
      ["download", "out"],
      ["clear", "clear"],
    ]);
  });

  it("offers no clear action when the tool gave no clear handler", () => {
    expect(ids(node({ file: textFile }))).not.toContain("clear");
  });

  it("offers only export for a read-only box with a file", () => {
    expect(ids(node({ file: textFile, readOnly: true, clear: () => {} }))).toStrictEqual([
      "open",
      "copy",
      "download",
    ]);
  });

  it("offers nothing for an empty read-only box", () => {
    expect(ids(node({ readOnly: true }))).toStrictEqual([]);
  });

  it("does not offer copy for a file that is neither text nor PNG", () => {
    expect(ids(node({ file: zipFile, readOnly: true }))).toStrictEqual(["open", "download"]);
    const png = new File(["x"], "a.png", { type: "image/png" });
    expect(ids(node({ file: png, readOnly: true }))).toContain("copy");
  });

  it("offers Share only when canShare says the file can be shared", () => {
    const n = node({ file: textFile, readOnly: true });
    const canShare = vi.fn<(data: ShareData) => boolean>(() => true);
    const yes = fileActions(n, env({ canShare }));
    expect(yes.map((a) => a.id)).toStrictEqual(["open", "copy", "download", "share"]);
    expect(yes.at(-1)?.group).toBe("out");
    expect(canShare).toHaveBeenCalledWith({ files: [textFile] });

    expect(ids(n, env({ canShare: () => false }))).not.toContain("share");
    expect(ids(n, env({}))).not.toContain("share");
    expect(
      ids(
        n,
        env({
          canShare: () => {
            throw new Error("no");
          },
        }),
      ),
    ).not.toContain("share");
  });

  it("shares the file, stays silent on AbortError and reports other failures", async () => {
    const notify = vi.fn<(message: string, intent: "info" | "error") => void>();
    const n = node({ file: textFile, readOnly: true, notify });
    const share = vi.fn<(data: ShareData) => Promise<void>>(() => Promise.resolve());
    const run = () =>
      fileActions(n, env({ canShare: () => true, share }))
        .find((a) => a.id === "share")!
        .run();

    await run();
    expect(share).toHaveBeenCalledWith({ files: [textFile], title: "note.txt" });
    expect(notify).not.toHaveBeenCalled();

    share.mockRejectedValueOnce(new DOMException("cancelled", "AbortError"));
    await run();
    expect(notify).not.toHaveBeenCalled();

    share.mockRejectedValueOnce(new Error("denied"));
    await run();
    expect(notify).toHaveBeenCalledWith("Could not share: denied", "error");
  });

  it("puts the send actions after export and before clear, for any box with a file", () => {
    const actions = fileActions(node({ file: zipFile, clear: () => {}, sendTargets }), env());
    expect(actions.map((a) => [a.id, a.group]).slice(-4)).toStrictEqual([
      ["download", "out"],
      ["send:a", "send"],
      ["send:new:b", "send"],
      ["clear", "clear"],
    ]);
    expect(ids(node({ file: zipFile, readOnly: true, sendTargets }))).toContain("send:a");
    // An empty box has nothing to send.
    expect(ids(node({ sendTargets }))).toStrictEqual(["choose", "paste"]);
  });
});
