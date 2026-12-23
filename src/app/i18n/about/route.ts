import { getMessages } from "next-intl/server";
import { ABOUT_SECTION, messagesSection } from "@/lib/i18n-sections";

// The About panel's messages, for the language the page is in (from its locale cookie, as the
// page's own messages are), loaded with the panel's code (see loadAboutSection). The URL names the
// language too, so the browser keeps one copy per language.
export async function GET() {
  return Response.json(messagesSection(await getMessages(), ABOUT_SECTION), {
    headers: { "cache-control": "private, max-age=86400" },
  });
}
