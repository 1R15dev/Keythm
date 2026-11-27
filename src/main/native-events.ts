export function legacyScrollAmount(event: {direction: number; rotation: number; amount: number}) {
  // uiohook.rotation already represents vertical Quartz axis-1 units on macOS
  // and wheel detents on Windows, matching pynput. `amount` is OS display scaling.
  return event.direction === 3 && Number.isFinite(event.rotation) ? event.rotation : 0;
}
