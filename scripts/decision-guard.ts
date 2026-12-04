// The pure part of the decision guard: it reads a diff and a pull request
// text. `decision-guard.mjs` is the command that CI runs. See "Decisions" in
// AGENTS.md.
//
// Decision: this is a check on the diff, not on the code. An agent that
// changes a guarded behaviour also changes the test that guards it, so tests
// alone do not hold a decision (issue #77). The check makes the author state
// the reversal where a reviewer reads it: in the pull request text.

const MARKER = /\bDecision:/u;
const ACK = /^Reverses-decision:\s*\S/mu;

export interface RemovedDecision {
  file: string;
  text: string;
}

/**
 * Lists the `Decision:` lines that a unified diff takes away. A line that is
 * only moved, or re-indented, is not listed: the same text comes back as an
 * added line.
 */
export function removedDecisions(diff: string): RemovedDecision[] {
  const removed: RemovedDecision[] = [];
  const added = new Set<string>();
  let file = "";
  for (const line of diff.split("\n")) {
    if (line.startsWith("--- ")) {
      file = line.slice(4).replace(/^a\//u, "");
    } else if (line.startsWith("+++ ")) {
      continue;
    } else if (line.startsWith("-") && MARKER.test(line)) {
      removed.push({ file, text: line.slice(1).trim() });
    } else if (line.startsWith("+") && MARKER.test(line)) {
      added.add(line.slice(1).trim());
    }
  }
  return removed.filter((entry) => !added.has(entry.text));
}

export function isAcknowledged(body: string | undefined): boolean {
  return ACK.test(body ?? "");
}
