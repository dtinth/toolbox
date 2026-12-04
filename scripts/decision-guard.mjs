// Fails a pull request that removes or rewrites a `Decision:` comment without
// saying so. The rules are in `decision-guard.ts`. See "Decisions" in
// AGENTS.md.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { isAcknowledged, removedDecisions } from "./decision-guard.ts";

const base = process.env.DECISION_GUARD_BASE ?? "";
if (base === "") {
  console.log("No base ref given, so there is nothing to compare.");
  process.exit(0);
}

const git = spawn("git", ["diff", "--unified=0", `${base}...HEAD`], {
  stdio: ["ignore", "pipe", "inherit"],
});
const closed = once(git, "close");
let stdout = "";
for await (const chunk of git.stdout.setEncoding("utf8")) {
  stdout += chunk;
}
const [code] = await closed;
if (code !== 0) {
  console.log(`git diff failed with exit code ${code}.`);
  process.exit(1);
}
const removed = removedDecisions(stdout);
if (removed.length === 0) {
  console.log("No Decision: comment was removed or changed.");
  process.exit(0);
}

console.log("This change removes or rewrites these Decision: comments:\n");
for (const entry of removed) {
  console.log(`  ${entry.file}: ${entry.text}`);
}
if (isAcknowledged(process.env.DECISION_GUARD_PR_BODY)) {
  console.log("\nThe pull request text has a Reverses-decision: line. OK.");
  process.exit(0);
}
console.log(
  "\nIf this is intended, add a line to the pull request text:\n\n" +
    "  Reverses-decision: <which decision, and why it no longer holds>\n\n" +
    'Then run the check again. See "Decisions" in AGENTS.md.',
);
process.exit(1);
