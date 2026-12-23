/** Stops every other sound on the page: two samples played over each other can judge neither. */
export function quietOthers(element: HTMLMediaElement): void {
  for (const other of document.querySelectorAll("audio")) if (other !== element && !other.paused) other.pause();
}
