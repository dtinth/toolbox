// The launcher is open or closed. One flag says which. The rules below only
// change that flag when the number of running tools changes.

/** With no tool running, Escape and the backdrop must not close the launcher. */
export function canClosePalette(runningCount: number): boolean {
  return runningCount > 0;
}

/**
 * The launcher's open flag after the number of running tools changed.
 * No tools left: show the launcher. First tool started: hide it.
 * Otherwise leave it as the person set it.
 */
export function paletteOpenAfterCountChange(
  open: boolean,
  previousCount: number | null,
  count: number,
): boolean {
  if (count === 0) {
    return true;
  }
  if (previousCount === 0) {
    return false;
  }
  return open;
}
