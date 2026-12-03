export interface ManifestEntry {
  id: string;
  name: string;
  icon?: string;
  description?: string;
  // The kinds of blob the tool takes in its first file box, as MIME patterns:
  // "*/*", "image/*" or an exact type. Static, so the "Send to" menu can offer a
  // tool that is not loaded yet.
  accepts?: string[];
}

export interface Manifest {
  tools: ManifestEntry[];
}

// A MIME pattern: "*/*", "type/*" or "type/subtype".
const MIME_PATTERN = /^(?:\*\/\*|[^/*\s]+\/(?:\*|[^/*\s]+))$/u;

function parseAccepts(value: unknown, i: number): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || !value.every((p) => typeof p === "string" && MIME_PATTERN.test(p))) {
    throw new TypeError(
      `invalid manifest: tools[${i}].accepts must be an array of MIME patterns such as "image/*"`,
    );
  }
  return value as string[];
}

export async function loadManifest(fetchJson: () => Promise<string>): Promise<Manifest> {
  const raw = await fetchJson();
  const parsed = JSON.parse(raw) as unknown;
  if (
    parsed === null ||
    typeof parsed !== "object" ||
    !("tools" in parsed) ||
    !Array.isArray(parsed.tools)
  ) {
    throw new Error("invalid manifest: expected { tools: [...] }");
  }
  const entries = (parsed as { tools: unknown[] }).tools.map((entry, i) => {
    if (entry === null || typeof entry !== "object") {
      throw new Error(`invalid manifest: tools[${i}] is not an object`);
    }
    const e = entry as Record<string, unknown>;
    if (typeof e.id !== "string" || typeof e.name !== "string") {
      throw new TypeError(`invalid manifest: tools[${i}] must have string id and name`);
    }
    const accepts = parseAccepts(e.accepts, i);
    const result: ManifestEntry = {
      id: e.id,
      name: e.name,
      icon: typeof e.icon === "string" ? e.icon : undefined,
      description: typeof e.description === "string" ? e.description : undefined,
    };
    // Only present when the tool lists it.
    if (accepts !== undefined) {
      result.accepts = accepts;
    }
    return result;
  });
  return { tools: entries };
}
