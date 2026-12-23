"use client";

import { useEffect, useRef, useState } from "react";
import { setToasterMount } from "@/lib/toast";

type Sonner = typeof import("@/components/ui/sonner");

// sonner's Toaster, mounted when the first toast is raised (see lib/toast). Loaded by import()
// into state rather than next/dynamic: a lazy component suspends on its first render, and React
// can hold suspended content back for 300ms.
export function LazyToaster() {
  const [sonner, setSonner] = useState<Sonner | null>(null);
  const listening = useRef<Promise<void> | null>(null);
  const markListening = useRef(() => {});
  useEffect(() => {
    setToasterMount(() => {
      listening.current ??= new Promise<void>((resolve) => {
        markListening.current = resolve;
        void import("@/components/ui/sonner").then(setSonner);
      });
      return listening.current;
    });
  }, []);
  // Runs after the Toaster's own effects, which subscribe it to new toasts.
  useEffect(() => {
    if (sonner) markListening.current();
  }, [sonner]);
  return sonner ? <sonner.Toaster /> : null;
}
