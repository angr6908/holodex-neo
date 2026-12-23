// Runs once as the server starts: keeps every org's live list ready (the all-orgs list, see
// ALL_ORGS_PATH), and what the home page opens to by default (the archive and clips tabs' first
// pages, and the Channels view's), so neither the first pages after a deploy nor the first after a
// quiet spell wait for a cold API. Not awaited: the server takes requests meanwhile.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const [liveList, api, requests, { DEFAULT_ORG }, codec, views] = await Promise.all([
    import("@/lib/server/live-list"),
    import("@/lib/server/api-seed"),
    import("@/lib/page-requests"),
    import("@/lib/consts"),
    import("@/lib/cookie-codec"),
    import("@/lib/channels-view"),
  ]);
  liveList.pinLiveList(liveList.ALL_ORGS_PATH);
  for (const tab of [codec.HOME_TABS.ARCHIVE, codec.HOME_TABS.CLIPS])
    api.pinApiResponse(
      requests.homeTabVideosPath(tab, requests.clipLangsOf({}), DEFAULT_ORG),
      requests.HOME_TAB_STALE_MS,
    );
  // As startHomeChannels asks for it with nothing chosen yet.
  const langs = requests.clipLangsOf({}).join(",");
  const channels = views.channelsFirstPage(undefined, [DEFAULT_ORG], DEFAULT_ORG, langs);
  for (const path of channels?.paths ?? []) api.pinApiResponse(path, views.CHANNEL_LIST_STALE_MS);
}
