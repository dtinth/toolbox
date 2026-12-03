// "Send to": move a blob from one tool's file box to another tool's file box.
//
// What a tool takes is static: the `accepts` MIME patterns in its manifest
// entry (ADR-0011). So the menu can offer a tool that is not loaded yet. A send
// hands the file to the target's first editable file box in its main window,
// exactly as a drop would (the box's own `resolve`, so `onFile` runs).

import { type ChildNode, type Node, type SendTarget, type WindowNode } from "./collector.ts";
import { type ManifestEntry } from "./manifest.ts";

// A file with no type is a plain binary blob.
const UNKNOWN_TYPE = "application/octet-stream";

// Whether a file of `type` is taken by one of the MIME `patterns` ("*/*",
// "image/*" or an exact type). Case and MIME parameters ("; charset=utf-8") do
// not matter.
export function accepts(patterns: readonly string[] | undefined, type: string): boolean {
  if (patterns === undefined) {
    return false;
  }
  const bare = type.split(";")[0].trim().toLowerCase();
  const actual = bare === "" ? UNKNOWN_TYPE : bare;
  return patterns.some((raw) => {
    const pattern = raw.toLowerCase();
    if (pattern === "*/*") {
      return true;
    }
    if (pattern.endsWith("/*")) {
      return actual.startsWith(pattern.slice(0, -1));
    }
    return pattern === actual;
  });
}

type FileNode = Extract<Node, { kind: "file" }>;

function findFileBox(children: ChildNode[]): FileNode | null {
  for (const child of children) {
    if (child.kind === "file" && child.readOnly !== true && child.canReceive !== false) {
      return child;
    }
    if (child.kind === "row") {
      const found = findFileBox(child.children);
      if (found !== null) {
        return found;
      }
    }
  }
  return null;
}

// The first editable file box in the main window, or null.
export function firstEditableFileBox(windows: readonly WindowNode[] | null): FileNode | null {
  const main = windows?.find((w) => w.id.endsWith("::__main__"));
  return main === undefined ? null : findFileBox(main.children);
}

// What the runtime says about one tool instance.
export interface SendInstance {
  instanceId: string;
  manifestId: string;
  name: string;
  // Loaded and not crashed: there is something to send to.
  ready: boolean;
  // What it drew last (its scoped windows), or null before the first draw.
  windows: readonly WindowNode[] | null;
}

// What the host (the page) gives the runtime: the manifest, and, when it can
// start tools, a way to start one. A locked embed has no `launch`.
export interface SendHost {
  tools: readonly ManifestEntry[];
  launch?: (manifestId: string) => { instanceId: string } | undefined;
}

export interface SendDeps {
  instances: () => SendInstance[];
  toast: (instanceId: string, message: string, intent: "info" | "error") => void;
  // Bring the tool's main window forward. "popout" means it sits in its own
  // browser window, which the page can only ask to come forward.
  raise: (instanceId: string) => "front" | "popout";
}

export type SendStatus = "loading" | "ok" | "crashed";

export interface Sender {
  setHost: (host: SendHost | null) => void;
  // The tools a file in `sourceId`'s boxes can be sent to.
  targetsFor: (sourceId: string, file: File) => SendTarget[];
  // The runtime drew an instance. A file waiting for it is delivered now.
  rendered: (instanceId: string, status: SendStatus) => void;
  // The instance is gone: it will never get its file.
  forget: (instanceId: string) => void;
}

function mainTitle(instance: SendInstance): string {
  const title = instance.windows?.find((w) => w.id.endsWith("::__main__"))?.title ?? "";
  return title === "" ? instance.name : title;
}

// Two running tools may share a title. Number them so the labels differ.
function uniqueLabels(labels: string[]): string[] {
  const seen = new Map<string, number>();
  for (const label of labels) {
    seen.set(label, (seen.get(label) ?? 0) + 1);
  }
  const next = new Map<string, number>();
  return labels.map((label) => {
    if (seen.get(label) === 1) {
      return label;
    }
    const n = (next.get(label) ?? 0) + 1;
    next.set(label, n);
    return `${label} (${n})`;
  });
}

export function createSender(deps: SendDeps): Sender {
  let host: SendHost | null = null;
  // Files waiting for a new instance to draw its first frame.
  const pending = new Map<string, File>();

  function find(instanceId: string): SendInstance | undefined {
    return deps.instances().find((i) => i.instanceId === instanceId);
  }

  // Hand the file to the instance's first editable file box. Says so when there
  // is none: a send never fails silently.
  function deliver(instanceId: string, file: File): void {
    const instance = find(instanceId);
    if (instance === undefined) {
      return;
    }
    const box = firstEditableFileBox(instance.windows);
    if (box === null) {
      deps.toast(instanceId, `${mainTitle(instance)} has no place for a file.`, "error");
      return;
    }
    box.resolve([file]);
    // The raised window is the feedback. A popup cannot be forced forward, so
    // say where the file went.
    if (deps.raise(instanceId) === "popout") {
      deps.toast(
        instanceId,
        `Sent ${file.name} to ${mainTitle(instance)}, which is in its own window.`,
        "info",
      );
    }
  }

  function targetsFor(sourceId: string, file: File): SendTarget[] {
    const tools = host?.tools ?? [];
    const byId = new Map(tools.map((t) => [t.id, t]));
    const running = deps
      .instances()
      .filter(
        (i) =>
          i.instanceId !== sourceId &&
          i.ready &&
          accepts(byId.get(i.manifestId)?.accepts, file.type),
      );
    const labels = uniqueLabels(running.map((i) => `Send to ${mainTitle(i)}`));
    const targets: SendTarget[] = running.map((i, n) => ({
      id: i.instanceId,
      label: labels[n],
      run: () => {
        if (find(i.instanceId) === undefined) {
          deps.toast(sourceId, `${i.name} was closed, so it did not get the file.`, "error");
          return;
        }
        deliver(i.instanceId, file);
      },
    }));
    const launch = host?.launch;
    if (launch !== undefined) {
      for (const tool of tools) {
        if (accepts(tool.accepts, file.type)) {
          targets.push({
            id: `new:${tool.id}`,
            label: `Open in new ${tool.name}`,
            run: () => {
              const started = launch(tool.id);
              if (started !== undefined) {
                pending.set(started.instanceId, file);
              }
            },
          });
        }
      }
    }
    return targets;
  }

  return {
    setHost: (next) => {
      host = next;
    },
    targetsFor,
    rendered: (instanceId, status) => {
      const file = pending.get(instanceId);
      if (file === undefined || status === "loading") {
        return;
      }
      pending.delete(instanceId);
      // Not inside the draw: `onFile` may ask for another one.
      queueMicrotask(() => {
        if (status === "crashed") {
          const instance = find(instanceId);
          if (instance !== undefined) {
            deps.toast(
              instanceId,
              `${instance.name} had an error, so it did not get the file.`,
              "error",
            );
          }
          return;
        }
        deliver(instanceId, file);
      });
    },
    forget: (instanceId) => {
      pending.delete(instanceId);
    },
  };
}
