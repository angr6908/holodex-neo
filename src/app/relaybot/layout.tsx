import { getMessages } from "next-intl/server";
import type { ReactNode } from "react";
import { MoreMessages } from "@/components/app/MoreMessages";
import { RELAY_BOT_SECTION, messagesSection } from "@/lib/i18n-sections";

// The messages of the relay bot's page, which other pages don't carry (see i18n-sections).
export default async function Layout({ children }: { children: ReactNode }) {
  return (
    <MoreMessages messages={messagesSection(await getMessages(), RELAY_BOT_SECTION)}>
      {children}
    </MoreMessages>
  );
}
