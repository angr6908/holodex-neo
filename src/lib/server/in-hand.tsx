import { type ReactNode, Suspense } from "react";

// Promises the server's caches gave settled (see startApiSeed and loadLiveList), and loads that have
// since finished: what a page renders with them needs no Suspense boundary. Process-wide, as a load
// one bundle started can be shared by another's page (see processCache).
const settled: WeakSet<Promise<unknown>> = ((globalThis as any)[
  Symbol.for("holodex.settledPromises")
] ??= new WeakSet());

export function settledWith<T>(value: T): Promise<T> {
  const promise = Promise.resolve(value);
  settled.add(promise);
  return promise;
}

export const isSettled = (promise: Promise<unknown>) => settled.has(promise);

export function markSettled<T>(promise: Promise<T>): Promise<T> {
  void promise.then(
    () => settled.add(promise),
    () => settled.add(promise),
  );
  return promise;
}

// A Suspense boundary for `children`, which wait for `data`, left out when the server has all of it
// already. React reveals content streamed after the first paint no sooner than 300ms after it (and
// after the previous reveal), so content the server can render at once goes in the first HTML.
export function Awaiting({
  data,
  fallback,
  children,
}: {
  data: Promise<unknown>[];
  fallback: ReactNode;
  children: ReactNode;
}) {
  return data.every((promise) => settled.has(promise)) ? (
    children
  ) : (
    <Suspense fallback={fallback}>{children}</Suspense>
  );
}
