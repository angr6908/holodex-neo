// Translation sections that only some pages show, kept out of the messages every page is given
// (the root layout's): every page's HTML carries its messages for hydration. The routes that show
// one give it back (see MoreMessages); the About panel, which any page can open, loads its own with
// its code (see loadAboutSection).
type Messages = Record<string, any>;

export const ABOUT_SECTION = ["about"];
export const ADD_CHANNEL_SECTION = ["channelRequest"];
export const RELAY_BOT_SECTION = ["views", "relayBot"];
export const EXTENSION_SECTION = ["views", "extension"];
const PAGE_SECTIONS = [ABOUT_SECTION, ADD_CHANNEL_SECTION, RELAY_BOT_SECTION, EXTENSION_SECTION];

// `messages` without the sections only some pages show.
export function sharedMessages(messages: Messages): Messages {
  let out = messages;
  for (const path of PAGE_SECTIONS) out = without(out, path);
  return out;
}

function without(messages: Messages, [key, ...rest]: string[]): Messages {
  if (!(key in messages)) return messages;
  const { [key]: section, ...others } = messages;
  if (!rest.length) return others;
  return { ...others, [key]: without(section ?? {}, rest) };
}

// Just the section at `path`, nested as in `messages`.
export function messagesSection(messages: Messages, path: string[]): Messages {
  const [key, ...rest] = path;
  const section = messages[key];
  if (section === undefined) return {};
  return { [key]: rest.length ? messagesSection(section, rest) : section };
}

// `more` merged into `messages`, section by section.
export function mergeMessages(messages: Messages, more: Messages): Messages {
  const out: Messages = { ...messages };
  for (const [key, value] of Object.entries(more)) {
    const current = out[key];
    out[key] =
      current && typeof current === "object" && value && typeof value === "object"
        ? mergeMessages(current, value)
        : value;
  }
  return out;
}
