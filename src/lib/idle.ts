// Whether part of the page is still streaming in: a Suspense boundary whose server HTML waits for
// its data (React marks one pending "$?", or "$~" while its reveal is queued, and "$" once done).
function streamingBoundary() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const data = (node as Comment).data;
    if (data === "$?" || data === "$~") return true;
  }
  return false;
}

// Resolves once no part of the page is streaming in: until then, a change to the app's state
// would make React throw that part's server HTML away and render it again. That is usually well
// before the whole document has arrived, which can wait on data the page only passes on to the
// browser (the requests the server starts with the page).
export const pageStreaming = () =>
  typeof document !== "undefined" && document.readyState === "loading" && streamingBoundary();

export function pageStreamed(): Promise<void> {
  if (!pageStreaming()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      observer.disconnect();
      document.removeEventListener("DOMContentLoaded", done);
      resolve();
    };
    // React completes a boundary by swapping its content in and marking its comment done.
    const observer = new MutationObserver(() => {
      if (!streamingBoundary()) done();
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    document.addEventListener("DOMContentLoaded", done, { once: true });
  });
}

// Images on screen, or about to be (lazy loading starts them a little below the fold).
const onScreen = (img: HTMLImageElement) => {
  const r = img.getBoundingClientRect();
  return r.bottom > 0 && r.top < window.innerHeight * 1.25 && r.width > 0;
};

// Resolves once the images on screen have loaded or failed, or after `maxMs`.
function onScreenImagesLoaded(maxMs: number) {
  const pending = Array.from(document.images).filter((img) => !img.complete && onScreen(img));
  if (!pending.length) return Promise.resolve();
  const loaded = pending.map(
    (img) =>
      new Promise<void>((resolve) => {
        img.addEventListener("load", () => resolve(), { once: true });
        img.addEventListener("error", () => resolve(), { once: true });
      }),
  );
  return Promise.race([
    Promise.all(loaded),
    new Promise<void>((resolve) => setTimeout(resolve, maxMs)),
  ]);
}

// Runs `callback` once the page has settled: after `delayMs`, once the images on screen have
// loaded, in the browser's next idle period. Background warm-ups (other tabs' lists, the watch
// page, lazily loaded UI) use it so they start as soon as what is on screen has finished
// loading, and never compete with it. Returns a cancel function.
export function runWhenSettled(callback: () => void, delayMs = 300) {
  let cancelled = false;
  let idle: number | undefined;
  const timer = setTimeout(() => {
    void onScreenImagesLoaded(5000).then(() => {
      if (cancelled) return;
      if ("requestIdleCallback" in window) idle = requestIdleCallback(callback, { timeout: 1000 });
      else callback();
    });
  }, delayMs);
  return () => {
    cancelled = true;
    clearTimeout(timer);
    if (idle !== undefined) cancelIdleCallback(idle);
  };
}
