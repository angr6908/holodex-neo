// Handlers that load what a press on an element would open, ahead of the press: once the mouse
// rests on it (passing over doesn't count), or when it is pressed (a press takes 50–150ms from
// pointerdown to click) or focused. No hooks, so a list can give every item its own.
const HOVER_DELAY_MS = 80;
// The hover in progress: one at a time, so moving to another element drops the last one's, but
// with every load of the elements the pointer entered at once (a link and the card around it, a
// link loading its page and its data), each entered with the same pointer event.
let hoverTimer: ReturnType<typeof setTimeout> | undefined;
let hoverEvent: Event | undefined;
let hoverLoads: Array<() => void> = [];

function endHover() {
  clearTimeout(hoverTimer);
  hoverEvent = undefined;
  hoverLoads = [];
}

export function intentHandlers(load: () => void) {
  return {
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      if (e.nativeEvent !== hoverEvent) {
        endHover();
        hoverEvent = e.nativeEvent;
        const loads = hoverLoads;
        hoverTimer = setTimeout(() => {
          for (const each of loads) each();
        }, HOVER_DELAY_MS);
      }
      hoverLoads.push(load);
    },
    onPointerLeave: endHover,
    onFocus: load,
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button === 0) load();
    },
  };
}
