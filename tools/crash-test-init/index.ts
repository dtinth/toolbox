import type { Api } from "../../api.d.ts";

// A tool whose init always throws, to try how the toolbox shows one that never
// got set up. Launch it from the palette; it stays on the desktop as a Crash notice.
export default function init(_api: Api) {
  throw new Error("Crash test (init) broke on purpose while starting.");
}
