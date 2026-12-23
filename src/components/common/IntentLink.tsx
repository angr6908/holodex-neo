"use client";

import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { intentHandlers } from "@/lib/intent";

type LinkProps = ComponentProps<typeof Link>;

// next/link, loading its page when the link is about to be followed (hovered, focused or pressed,
// see intentHandlers) rather than when it scrolls into view. Every page here renders per request,
// so a link's viewport prefetch gets only its route's outline (two requests, for each link on
// screen), and following it still waits for the server. A client navigation's render of any page
// needs no data (the page loads its own), so the whole of it is loaded here, and the press finds
// it in hand.
export default function IntentLink({
  href,
  prefetch: _prefetch,
  onPointerEnter,
  onPointerLeave,
  onFocus,
  onPointerDown,
  ...props
}: LinkProps) {
  const router = useRouter();
  const intent = intentHandlers(() => {
    if (typeof href === "string") router.prefetch(href, { kind: PrefetchKind.FULL });
  });
  return (
    <Link
      href={href}
      prefetch={false}
      onPointerEnter={(e) => {
        intent.onPointerEnter(e);
        onPointerEnter?.(e);
      }}
      onPointerLeave={(e) => {
        intent.onPointerLeave();
        onPointerLeave?.(e);
      }}
      onFocus={(e) => {
        intent.onFocus();
        onFocus?.(e);
      }}
      onPointerDown={(e) => {
        intent.onPointerDown(e);
        onPointerDown?.(e);
      }}
      {...props}
    />
  );
}
