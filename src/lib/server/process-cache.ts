// A cache shared by the whole server process. The server's bundles (each route's, the API route's,
// instrumentation's) can each have their own copy of a module, and with it of a module-level Map;
// one kept on globalThis under the same name is the same Map in all of them.
export function processCache<K, V>(name: string): Map<K, V> {
  const caches = ((globalThis as any)[Symbol.for("holodex.processCaches")] ??= new Map());
  let cache = caches.get(name);
  if (!cache) caches.set(name, (cache = new Map()));
  return cache;
}
