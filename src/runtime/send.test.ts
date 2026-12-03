import { describe, expect, it, vi } from "vite-plus/test";
import { type WindowNode } from "./collector.ts";
import {
  accepts,
  createSender,
  firstEditableFileBox,
  type SendDeps,
  type SendHost,
  type SendInstance,
} from "./send.ts";

describe("accepts", () => {
  it("matches */*, a type family and an exact type", () => {
    expect(accepts(["*/*"], "application/pdf")).toBeTruthy();
    expect(accepts(["image/*"], "image/png")).toBeTruthy();
    expect(accepts(["image/*"], "text/plain")).toBeFalsy();
    expect(accepts(["application/pdf"], "application/pdf")).toBeTruthy();
    expect(accepts(["application/pdf"], "application/zip")).toBeFalsy();
    expect(accepts(["text/plain", "image/*"], "image/gif")).toBeTruthy();
  });

  it("takes a file with no type as application/octet-stream", () => {
    expect(accepts(["*/*"], "")).toBeTruthy();
    expect(accepts(["application/octet-stream"], "")).toBeTruthy();
    expect(accepts(["image/*"], "")).toBeFalsy();
  });

  it("ignores case and MIME parameters", () => {
    expect(accepts(["text/plain"], "Text/Plain; charset=utf-8")).toBeTruthy();
    expect(accepts(["IMAGE/*"], "image/png")).toBeTruthy();
  });

  it("takes nothing when there are no patterns", () => {
    expect(accepts(undefined, "image/png")).toBeFalsy();
    expect(accepts([], "image/png")).toBeFalsy();
  });

  it("does not let a family match a longer family name", () => {
    expect(accepts(["image/*"], "imagery/png")).toBeFalsy();
  });
});

const file = new File(["x"], "a.png", { type: "image/png" });

function mainWindow(instanceId: string, children: WindowNode["children"], title = ""): WindowNode {
  return { kind: "window", id: `${instanceId}::__main__`, title, children, menus: [] };
}

function box(over: Record<string, unknown> = {}) {
  return { kind: "file" as const, file: null, resolve: vi.fn<(files: File[]) => void>(), ...over };
}

describe("firstEditableFileBox", () => {
  it("skips read-only boxes and boxes with no onFile, and looks inside rows", () => {
    const wanted = box();
    const windows = [
      mainWindow("t", [
        box({ readOnly: true }),
        box({ canReceive: false }),
        { kind: "row", children: [wanted] },
      ]),
    ];
    expect(firstEditableFileBox(windows)).toBe(wanted);
  });

  it("looks only in the main window", () => {
    const other: WindowNode = { ...mainWindow("t", [box()]), id: "t::second" };
    expect(firstEditableFileBox([other])).toBeNull();
    expect(firstEditableFileBox(null)).toBeNull();
  });
});

function setup(instances: SendInstance[], host: SendHost | null = null) {
  const toast = vi.fn<SendDeps["toast"]>();
  const raise = vi.fn<SendDeps["raise"]>(() => "front");
  const sender = createSender({ instances: () => instances, toast, raise });
  sender.setHost(host);
  return { sender, toast, raise };
}

function running(
  instanceId: string,
  manifestId: string,
  over: Partial<SendInstance> = {},
): SendInstance {
  return {
    instanceId,
    manifestId,
    name: manifestId,
    ready: true,
    windows: [mainWindow(instanceId, [box()])],
    ...over,
  };
}

const labels = (targets: { label: string }[]) => targets.map((t) => t.label);

describe("send targets", () => {
  const tools = [
    { id: "src", name: "Source", accepts: ["*/*"] },
    { id: "img", name: "Imager", accepts: ["image/*"] },
    { id: "txt", name: "Texter", accepts: ["text/*"] },
    { id: "none", name: "None" },
  ];

  it("lists running tools that take the type, but not the source, and a new one per tool", () => {
    const { sender } = setup(
      [running("s1", "src"), running("i1", "img"), running("t1", "txt"), running("n1", "none")],
      { tools, launch: () => undefined },
    );
    expect(labels(sender.targetsFor("s1", file))).toStrictEqual([
      "Send to img",
      "Open in new Source",
      "Open in new Imager",
    ]);
  });

  it("names a running tool by its window title", () => {
    const { sender } = setup(
      [running("s1", "src"), running("i1", "img", { windows: [mainWindow("i1", [], "Photos")] })],
      { tools },
    );
    expect(labels(sender.targetsFor("s1", file))).toStrictEqual(["Send to Photos"]);
  });

  it("numbers running tools that would get the same label", () => {
    const { sender } = setup(
      [running("s1", "src"), running("i1", "img"), running("i2", "img"), running("t1", "txt")],
      { tools },
    );
    expect(labels(sender.targetsFor("s1", file))).toStrictEqual([
      "Send to img (1)",
      "Send to img (2)",
    ]);
  });

  it("skips tools that are loading or crashed", () => {
    const { sender } = setup([running("s1", "src"), running("i1", "img", { ready: false })], {
      tools,
    });
    expect(sender.targetsFor("s1", file)).toStrictEqual([]);
  });

  it("offers no Open in new when the host cannot launch (a locked embed)", () => {
    const { sender } = setup([running("s1", "src"), running("i1", "img")], { tools });
    expect(labels(sender.targetsFor("s1", file))).toStrictEqual(["Send to img"]);
  });

  it("offers nothing before a host is set", () => {
    const { sender } = setup([running("s1", "src"), running("i1", "img")]);
    expect(sender.targetsFor("s1", file)).toStrictEqual([]);
  });

  it("matches a typeless file to */* tools only", () => {
    const { sender } = setup([running("s1", "src"), running("i1", "img")], { tools });
    expect(sender.targetsFor("s1", new File(["x"], "blob"))).toStrictEqual([]);
  });
});

function openNew(over: Partial<SendInstance>) {
  const tools = [{ id: "img", name: "Imager", accepts: ["image/*"] }];
  const instances = [running("s1", "img")];
  const launch = vi.fn<(id: string) => { instanceId: string }>(() => ({ instanceId: "n1" }));
  const ctx = setup(instances, { tools, launch });
  ctx.sender
    .targetsFor("s1", file)
    .find((t) => t.label === "Open in new Imager")!
    .run();
  expect(launch).toHaveBeenCalledWith("img");
  instances.push(running("n1", "img", over));
  return ctx;
}
const flush = () => Promise.resolve();

describe("sending", () => {
  const tools = [{ id: "img", name: "Imager", accepts: ["image/*"] }];

  it("hands the file to the first editable box and raises the window", () => {
    const target = box();
    const { sender, raise, toast } = setup(
      [running("s1", "img"), running("i1", "img", { windows: [mainWindow("i1", [target])] })],
      { tools },
    );
    sender.targetsFor("s1", file)[0].run();
    expect(target.resolve).toHaveBeenCalledWith([file]);
    expect(raise).toHaveBeenCalledWith("i1");
    expect(toast).not.toHaveBeenCalled();
  });

  it("says where the file went when the window is a popup", () => {
    const { sender, raise, toast } = setup([running("s1", "img"), running("i1", "img")], { tools });
    raise.mockReturnValue("popout");
    sender.targetsFor("s1", file)[0].run();
    expect(toast).toHaveBeenCalledWith(
      "i1",
      "Sent a.png to img, which is in its own window.",
      "info",
    );
  });

  it("shows an error when the target has no editable file box", () => {
    const { sender, toast, raise } = setup(
      [
        running("s1", "img"),
        running("i1", "img", { windows: [mainWindow("i1", [box({ readOnly: true })], "Photos")] }),
      ],
      { tools },
    );
    sender.targetsFor("s1", file)[0].run();
    expect(toast).toHaveBeenCalledWith("i1", "Photos has no place for a file.", "error");
    expect(raise).not.toHaveBeenCalled();
  });

  it("says so when the target was closed after the menu opened", () => {
    const instances = [running("s1", "img"), running("i1", "img")];
    const { sender, toast } = setup(instances, { tools });
    const [target] = sender.targetsFor("s1", file);
    instances.pop();
    target.run();
    expect(toast).toHaveBeenCalledWith(
      "s1",
      "img was closed, so it did not get the file.",
      "error",
    );
  });

  describe("to a new instance", () => {
    it("waits for the first frame, then delivers once", async () => {
      const target = box();
      const { sender, toast } = openNew({ windows: [mainWindow("n1", [target])] });
      sender.rendered("n1", "loading");
      await flush();
      expect(target.resolve).not.toHaveBeenCalled();
      sender.rendered("n1", "ok");
      expect(target.resolve).not.toHaveBeenCalled();
      await flush();
      expect(target.resolve).toHaveBeenCalledWith([file]);
      sender.rendered("n1", "ok");
      await flush();
      expect(target.resolve).toHaveBeenCalledTimes(1);
      expect(toast).not.toHaveBeenCalled();
    });

    it("shows an error when the tool crashed", async () => {
      const { sender, toast } = openNew({ windows: [] });
      sender.rendered("n1", "crashed");
      await flush();
      expect(toast).toHaveBeenCalledWith(
        "n1",
        "img had an error, so it did not get the file.",
        "error",
      );
    });

    it("drops the file when the instance is closed first", async () => {
      const target = box();
      const { sender, toast } = openNew({ windows: [mainWindow("n1", [target])] });
      sender.forget("n1");
      sender.rendered("n1", "ok");
      await flush();
      expect(target.resolve).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
    });

    it("shows an error when the new tool has no file box", async () => {
      const { sender, toast } = openNew({ windows: [mainWindow("n1", [])] });
      sender.rendered("n1", "ok");
      await flush();
      expect(toast).toHaveBeenCalledWith("n1", "img has no place for a file.", "error");
    });
  });
});
