import { getMessages } from "next-intl/server";
import type { ReactNode } from "react";
import { MoreMessages } from "@/components/app/MoreMessages";
import { ADD_CHANNEL_SECTION, messagesSection } from "@/lib/i18n-sections";

// The messages of the channel request form, which other pages don't carry (see i18n-sections).
export default async function Layout({ children }: { children: ReactNode }) {
  return (
    <MoreMessages messages={messagesSection(await getMessages(), ADD_CHANNEL_SECTION)}>
      {children}
    </MoreMessages>
  );
}
