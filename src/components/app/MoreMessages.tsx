"use client";

import { NextIntlClientProvider, useLocale, useMessages } from "next-intl";
import { type ReactNode, useMemo } from "react";
import { mergeMessages } from "@/lib/i18n-sections";

// The messages given above, with `messages` (sections only some pages show, see i18n-sections).
// A nested provider's messages replace its parent's, so they're merged here; in a client component
// it needs its locale given too (the rest it takes from its parent).
export function MoreMessages({
  messages,
  children,
}: {
  messages: Record<string, any>;
  children: ReactNode;
}) {
  const locale = useLocale();
  const parent = useMessages();
  const merged = useMemo(() => mergeMessages(parent, messages), [parent, messages]);
  return (
    <NextIntlClientProvider locale={locale} messages={merged}>
      {children}
    </NextIntlClientProvider>
  );
}
