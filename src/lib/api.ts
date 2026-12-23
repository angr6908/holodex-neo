import { API_FRESH_HEADER, CACHE_TTL_MS, CHANNEL_URL_REGEX, VIDEO_URL_REGEX } from "@/lib/consts";
import { pageStreamed } from "@/lib/idle";
import { isLiveInWindow, liveListOrgs, liveListPath, queryString as qs } from "@/lib/live-list";
import { type ApiSeed, channelPath, channelVideosPath, videoPath } from "@/lib/page-requests";
import { dayjs } from "@/lib/time";
import {
  type VideoSearchPage,
  type VideoSearchQuery,
  videoSearchBody,
  videoSearchPage,
} from "@/lib/video-search";

const MCHATX = "https://repo.mchatx.org";
const MAX_CONCURRENT = 6;
// A request the server started with the page is only used by a request made soon after it loaded.
const SEED_TTL_MS = 30_000;

let active = 0;
const queue: Array<() => void> = [];
const cache = new Map<string, { data: any; ts: number }>();
const inflight = new Map<string, Promise<any>>();

const drain = () => {
  while (active < MAX_CONCURRENT && queue.length) queue.shift()!();
};

const enqueue = <T>(fn: () => Promise<T>) =>
  new Promise<T>((resolve, reject) => {
    const run = () => {
      active++;
      fn()
        .then(resolve, reject)
        .finally(() => {
          active--;
          drain();
        });
    };
    if (active < MAX_CONCURRENT) run();
    else queue.push(run);
  });

const requestKey = (url: string, config?: any) => url + (config ? JSON.stringify(config) : "");

// Records an in-flight request so identical requests share it, and caches its response.
function track(key: string, request: Promise<any>): Promise<any> {
  const p = request
    .then((res) => {
      cache.set(key, { data: res, ts: Date.now() });
      return res;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

function dedupGet<T>(url: string, config?: any, force = false): Promise<T> {
  const key = requestKey(url, config);
  const e = cache.get(key);
  if (!force && e) {
    if (Date.now() - e.ts < CACHE_TTL_MS) return Promise.resolve(e.data);
    cache.delete(key);
  }
  const existing = inflight.get(key);
  if (existing) return existing;
  // A forced request takes no stale response from the API route either (see cachedApiGet).
  const sent = force
    ? { ...config, headers: { ...config?.headers, [API_FRESH_HEADER]: "1" } }
    : config;
  return track(
    key,
    enqueue(() => ax.get(url, sent)),
  );
}

// As dedupGet, for a v3 POST whose response depends only on its body (a video search).
function dedupPost<T>(url: string, body: unknown): Promise<T> {
  const key = `POST ${url} ${JSON.stringify(body)}`;
  const e = cache.get(key);
  if (e) {
    if (Date.now() - e.ts < CACHE_TTL_MS) return Promise.resolve(e.data);
    cache.delete(key);
  }
  return inflight.get(key) ?? track(key, enqueue(() => ax3.post(url, body)));
}

// Responses update the app's state, so one that arrives while part of the page is still
// streaming in waits for it (see pageStreamed).
const afterDocument = <T>(request: Promise<T>) =>
  request.then(
    async (value) => {
      await pageStreamed();
      return value;
    },
    async (error) => {
      await pageStreamed();
      throw error;
    },
  );

// The app's HTTP client: fetch, answering as axios did before it (axios was 40KB of script every
// page loaded): the parsed body as `data`, with the `status`; a failed response rejects with an
// error whose `response` holds both. A body goes as JSON unless it is a string already.
type HttpConfig = { headers?: Record<string, string>; data?: unknown; timeout?: number };
type HttpResponse = { data: any; status: number };
const ABSOLUTE_URL = /^([a-z][a-z\d+\-.]*:)?\/\//i;

async function send(method: string, url: string, body: unknown, config: HttpConfig) {
  const payload = body === undefined ? config.data : body;
  const headers: Record<string, string> = {
    Accept: "application/json, text/plain, */*",
    ...config.headers,
  };
  const json = payload != null && typeof payload !== "string";
  if (json) headers["Content-Type"] ??= "application/json";
  const res = await fetch(url, {
    method,
    headers,
    body: payload == null ? undefined : json ? JSON.stringify(payload) : (payload as string),
    signal: config.timeout ? AbortSignal.timeout(config.timeout) : undefined,
  });
  const text = await res.text();
  let data: any = text;
  try {
    if (text) data = JSON.parse(text);
  } catch {}
  const response: HttpResponse = { data, status: res.status };
  if (!res.ok)
    throw Object.assign(new Error(`Request failed with status code ${res.status}`), { response });
  return response;
}

function client(base: string, timeout?: number, after = (r: Promise<HttpResponse>) => r) {
  const at = (url: string) =>
    !base || ABSOLUTE_URL.test(url) ? url : `${base}/${url.replace(/^\/+/, "")}`;
  const call = (method: string, url: string, body: unknown, config?: HttpConfig) =>
    after(send(method, at(url), body, { timeout, ...config }));
  return {
    get: (url: string, config?: HttpConfig) => call("GET", url, undefined, config),
    delete: (url: string, config?: HttpConfig) => call("DELETE", url, undefined, config),
    post: (url: string, body?: unknown, config?: HttpConfig) => call("POST", url, body, config),
    put: (url: string, body?: unknown, config?: HttpConfig) => call("PUT", url, body, config),
    patch: (url: string, body?: unknown, config?: HttpConfig) => call("PATCH", url, body, config),
  };
}
const ax = client("/api/v2", 30000, afterDocument);
const ax3 = client("/api/v3", 30000, afterDocument);
// Requests anywhere else, as they are.
export const http = client("");

// Requests the server started loading with the page (home's live lists, see app/page.tsx; the
// channel and watch pages', see lib/page-requests), by request path.
const seeds = new Map<string, Promise<any>>();

export function seedApiRequests(list?: ApiSeed[] | null) {
  // A promise passed from the server arrives as a thenable whose then() doesn't chain.
  for (const { path, data } of list || []) seeds.set(path, Promise.resolve(data));
}

// The seed for a request, used only while the page is fresh: seeds come with the document, and
// a later client-side navigation back may reuse its cached payload, seeds and all.
function takeSeed(path: string) {
  const seed = seeds.get(path);
  seeds.delete(path);
  return seed && performance.now() < SEED_TTL_MS ? seed : null;
}

// The response body the server got for a request it started with the page, if any, leaving the
// seed for the request itself (for when the caller can't wait for it).
export function peekSeed(path: string): Promise<any> | null {
  const seed = seeds.get(path);
  return seed && performance.now() < SEED_TTL_MS ? seed : null;
}

// A GET the server may have started with the page: the response it got (a successful one, hence
// the status), or, if it has none or its request failed, a request made from here.
function seededGet(path: string) {
  const seed = takeSeed(path);
  if (!seed) return ax.get(path);
  return seed.then((data) => (data == null ? ax.get(path) : { data, status: 200 }));
}

// dedupGet for a request the server may have started with the page (see seededGet).
function seededDedupGet(path: string) {
  const seed = takeSeed(path);
  if (!seed) return dedupGet(path);
  return seed.then((data) => (data == null ? dedupGet(path) : { data, status: 200 }));
}

// v3 autocomplete returns groups ({ vtuber, topic }); flatten them to v2's typed suggestion list.
function normalizeAutocomplete(data: any) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  const out: any[] = [];
  for (const v of data.vtuber || [])
    out.push({
      type: "channel",
      value: v.id,
      text: v.english_name || v.name,
      name: v.name,
      english_name: v.english_name,
      org: v.org,
    });
  for (const tp of data.topic || []) out.push({ type: "topic", value: tp.id, text: tp.id });
  return out;
}
const H = (jwt?: string | null) => (jwt ? { Authorization: `BEARER ${jwt}` } : {});

export type ItunesTrack = {
  artistName: string;
  artworkUrl100: string;
  collectionName?: string;
  releaseDate?: string;
  trackCensoredName?: string;
  trackId: number;
  trackName: string;
  trackTimeMillis: number;
  trackViewUrl?: string;
};
type ItunesResponse = { results?: ItunesTrack[] };

export function jsonpItunes(
  query: string,
  { country = "JP", lang, limit = 10 }: { country?: string; lang?: string; limit?: number } = {},
): Promise<ItunesResponse> {
  return new Promise((resolve, reject) => {
    const cb = `itunes_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const w = window as any;
    const p = new URLSearchParams({
      term: query,
      entity: "musicTrack",
      country,
      limit: String(limit),
      callback: cb,
    });
    if (lang) p.set("lang", lang);
    const script = document.createElement("script");
    const cleanup = () => {
      delete w[cb];
      script.remove();
    };
    w[cb] = (data: ItunesResponse) => {
      resolve(data);
      cleanup();
    };
    script.onerror = () => {
      cleanup();
      reject(new Error("iTunes search failed"));
    };
    script.src = `https://itunes.apple.com/search?${p.toString()}`;
    document.head.appendChild(script);
  });
}

export const api = {
  orgs: () =>
    afterDocument(
      fetch(`/statics/orgs.json`).then((r) => {
        if (!r.ok) throw new Error(`Failed to load orgs: HTTP ${r.status}`);
        return r.json();
      }),
    ),
  stats: () => afterDocument(http.get(`/statics/stats.json`)),
  channels: (q: Record<string, any> = {}) => dedupGet(`/channels?${qs(q)}`),
  // A channel list by its path, as channelListPaths gives it.
  channelsAt: (path: string) => dedupGet(path),
  videos: (q: Record<string, any> = {}) => seededDedupGet(`/videos?${qs(q)}`),
  // A list of videos by its path, as homeTabVideosPath writes it.
  videosAt: (path: string) => seededDedupGet(path),
  live: ({ org, ...q }: Record<string, any> = {}, { force = false }: { force?: boolean } = {}) => {
    const url = liveListPath(org, q);
    const config = { timeout: 10000 };
    // The list the server loaded with the page answers this request (and any identical one made
    // meanwhile); if it failed, the retry below requests it.
    const seeded = takeSeed(url);
    if (seeded)
      track(
        requestKey(url, config),
        seeded.then((data) => ({ data })),
      );
    return dedupGet<any>(url, config, force)
      .catch(() => dedupGet<any>(url, config, force))
      .then((res: any) => (res.data || []).filter(isLiveInWindow));
  },
  channel: (id: string) => seededGet(channelPath(id)),
  video: (id: string, lang?: string, c?: number) => seededGet(videoPath(id, lang, c)),
  // Current title/category and channel bio for a Twitch login, or null when unavailable.
  twitchStreamInfo: (
    login: string,
  ): Promise<{ title?: string; category?: string; description?: string } | null> =>
    fetch(`/twitch-stream-info?login=${encodeURIComponent(login)}`).then((r) =>
      r.ok ? r.json() : null,
    ),
  // v3 suggests only VTubers and topics, the filters video search takes; v2 also suggests clip
  // channels and orgs.
  searchAutocomplete(
    query: string,
    { type, n, version = "v3" }: { type?: string; n?: number; version?: "v2" | "v3" } = {},
  ) {
    // A video URL matches no suggestions.
    if (VIDEO_URL_REGEX.test(query)) return Promise.resolve({ data: [] });
    const ch = query.match(CHANNEL_URL_REGEX);
    return (version === "v3" ? ax3 : ax)
      .get(`/search/autocomplete?${qs({ q: ch?.groups?.id || query, t: type, n })}`)
      .then((res: any) => ({ ...res, data: normalizeAutocomplete(res.data) }));
  },
  searchVideo(query: VideoSearchQuery, offset: number, limit: number): Promise<VideoSearchPage> {
    const body = videoSearchBody(query, offset, limit);
    if (!body) return Promise.resolve({ items: [], total: null });
    // Shared: the search page's first request usually finds it under way (see preloadSearch).
    return dedupPost<any>("/search/videoSearch", body).then((res) => videoSearchPage(res.data));
  },
  searchVideoByOrgs: (
    query: VideoSearchQuery,
    requests: Array<{ org: string; offset: number }>,
    limit: number,
  ) => http.post("/api/search/multi-org", { query, requests, limit }, { timeout: 35000 }),
  searchChannel: (q: any) => ax.post("/search/channelSearch", q),
  searchMusicdexSongs(query: string) {
    const searchBody = {
      query: {
        bool: {
          must: [
            {
              bool: {
                must: [
                  {
                    multi_match: {
                      query,
                      fields: [
                        "general^3",
                        "general.romaji^0.5",
                        "original_artist^2",
                        "original_artist.romaji^0.5",
                      ],
                      type: "most_fields",
                    },
                  },
                  { multi_match: { query, fields: ["name.ngram", "name"], type: "most_fields" } },
                ],
              },
            },
          ],
        },
      },
      size: 12,
      _source: { includes: ["*"], excludes: [] },
      from: 0,
      sort: [{ _score: { order: "desc" } }],
    };
    return ax
      .post(
        "/musicdex/elasticsearch/search",
        `{"preference":"results"}\n${JSON.stringify(searchBody)}\n`,
        {
          headers: {
            "Content-Type": "application/x-ndjson",
            Accept: "application/json, text/plain, */*",
          },
        },
      )
      .then((res: any) => res.data?.responses?.[0]?.hits?.hits || []);
  },
  // Shared: a navigation's wait, the list and a preload (see preloadChannel) ask for it at once.
  channelVideos: (
    id: string,
    { type = "videos", query = {} }: { type?: string; query?: Record<string, any> },
  ) => seededDedupGet(channelVideosPath(id, type, query)) as Promise<any>,
  login: (jwt: string | null, token: string, service: string) =>
    ax.post("/user/login", { token, service }, { headers: H(jwt) }),
  loginIsValid: (jwt: string | null) =>
    ax
      .get("/user/refresh", { headers: H(jwt) })
      .then((r) => (r.status === 200 && r.data.jwt && r.data.user ? r : false))
      .catch((e) => e.response || false),
  changeUsername: (jwt: string | null, name: string) =>
    ax.post("/user", { name }, { headers: H(jwt) }).catch(() => false),
  resetAPIKey: (jwt: string | null) =>
    ax
      .get("/user/createKey", { headers: H(jwt) })
      .catch(() => alert("something went wrong creating your key...")),
  favorites: (jwt: string | null) => ax.get("/users/favorites", { headers: H(jwt) }),
  favoritesVideos: (jwt: string | null, q: Record<string, any> = {}) =>
    ax.get(`/users/videos?${qs(q)}`, { headers: H(jwt) }),
  favoritesLive({ includePlaceholder = false } = {}, jwt: string | null) {
    return ax
      .get(`/users/live?includePlaceholder=${includePlaceholder}`, {
        headers: H(jwt),
        timeout: 20000,
      })
      .then((r) =>
        r.data
          .filter(isLiveInWindow)
          .filter(
            (l: any) => l.start_actual || dayjs(l.start_scheduled).isBefore(dayjs().add(3, "w")),
          ),
      );
  },
  allLive(orgs: string[] = [], q: Record<string, any> = {}, opts: { force?: boolean } = {}) {
    return Promise.all(liveListOrgs(orgs || []).map((org) => api.live({ ...q, org }, opts))).then(
      (r) => r.flat(),
    );
  },
  patchFavorites: (jwt: string | null, ops: any[]) =>
    ax.patch("/users/favorites", ops, { headers: H(jwt) }),
  topics: () => ax.get("/topics"),
  getVideoTopic: (id: string) => ax.get(`/videos/${id}/topic`),
  topicSet: (topicId: string, videoId: string, jwt?: string | null) =>
    ax.post("/topics/video", { videoId, topicId }, { headers: H(jwt) }),
  tryCreateSong: (song: any, jwt?: string | null) => ax.put("/songs", song, { headers: H(jwt) }),
  deleteSong: (song: any, jwt?: string | null) =>
    ax.delete("/songs", { data: { ...song }, headers: H(jwt) }),
  deleteMentions: (id: string, channelIds: string[], jwt?: string | null) =>
    ax.delete(`videos/${id}/mentions`, { data: { channel_ids: channelIds }, headers: H(jwt) }),
  addMention: (id: string, channel_id: string, jwt?: string | null) =>
    ax.post(`videos/${id}/mentions`, { channel_id }, { headers: H(jwt) }),
  songListByVideo: (channel_id: string, video_id: string, allowCache = true) =>
    ax.post(`/songs/latest?c=${allowCache ? "_" : Math.floor(Math.random() * 100)}`, {
      channel_id,
      video_id,
      limit: 1000,
    }),
  chatHistory: (id: string, q: Record<string, any> = {}) => ax.get(`videos/${id}/chats?${qs(q)}`),
  getMentions: (id: string) => ax.get(`videos/${id}/mentions`),
  getPlaylistList: (jwt: string) => ax.get("/users/playlists", { headers: H(jwt) }),
  getPlaylist: (id: string | number) => ax.get(`/playlist/${id}`),
  savePlaylist: (obj: any, jwt: string) => ax.post("/playlist/", obj, { headers: H(jwt) }),
  deletePlaylist: (id: string | number, jwt: string) =>
    ax.delete(`/playlist/${id}`, { headers: H(jwt) }),
  reportVideo: (id: string, body: any[], jwt: string) =>
    ax.post(`/reports/video/${id}`, body, { headers: H(jwt) }),
  trackMultiviewLink: (link: string) => ax.get(`/multiview/record/${link}`),
  discordServerInfo: (invite: string) => ax.get(`https://discord.com/api/v8/invites/${invite}`),
  addPlaceholderStream: (body: any, jwt?: string | null, token?: string) =>
    ax.post(`videos/placeholder${token ? `?token=${token}` : ""}`, body, { headers: H(jwt) }),
  getPlaylistState: (id: string, jwt?: string | null) =>
    ax.get(`/video-playlist/${id}`, { headers: H(jwt) }),
  addVideoToPlaylist: (id: string, plId: string | number, jwt?: string | null) =>
    ax.put(`/video-playlist/${plId}/${id}`, null, { headers: H(jwt) }),
  deleteVideoFromPlaylist: (id: string, plId: string | number, jwt?: string | null) =>
    ax.delete(`/video-playlist/${plId}/${id}`, { headers: H(jwt) }),
  postTL: (a: any) =>
    ax.post(
      `/videos/${a.videoId}/chats?${qs({ lang: a.lang, custom_video_id: a.custom_video_id })}`,
      a.body,
      { headers: H(a.jwt) },
    ),
  getTLStats: (jwt: string, q: any) => ax.get(`/tlutil?${qs(q)}`, { headers: H(jwt) }),
  postTLLog(a: {
    videoId: string;
    jwt?: string;
    body: any;
    lang: string;
    custom_video_id?: string;
    override?: boolean;
  }) {
    const headers: Record<string, string> = { ...H(a.jwt) };
    if (a.override) headers.Override = "true";
    return ax.post(
      `/videos/${a.videoId}/scripteditor/log?${qs({ lang: a.lang, custom_video_id: a.custom_video_id })}`,
      a.body,
      { headers },
    );
  },
  postChangeLink: (a: { jwt?: string; body: any }) =>
    ax.post("/tlutil/updateCustomLink", a.body, { headers: H(a.jwt) }),
  checkMchadMigrate: (Room: string, Pass: string) =>
    ax.post("/tlutil/migrate/check", { Room, Pass }),
  claimMchadMigrate: (jwt: string, Room: string, Pass: string) =>
    ax.post("/tlutil/migrate/claim", { Room, Pass }, { headers: H(jwt) }),
  relayBotLogin: (code: string, mode: any) =>
    http.post(`${MCHATX}/holodexproxybot/user`, { code, mode }),
  relayBotCheckBotPresence: (ids: string[]) =>
    http.post(`${MCHATX}/holodexproxybot/guild`, { ids }),
  relayBotGetChannels: (guild: string) =>
    http.post(`${MCHATX}/holodexproxybot/channel`, { guild }),
  relayBotGetSettingChannel: (channel: string) =>
    http.post(`${MCHATX}/holodexproxybot/data`, { channel }),
  relayBotSubmitData: (Address: string, SubChannel: any) =>
    http.post(`${MCHATX}/holodexproxybot/submit`, { Address, SubChannel }),
  relayBotTrigger: (Address: string, mode: any, link: string, lang: string) =>
    http.post(`${MCHATX}/holodexproxybot/trigger`, { Address, mode, link, lang }),
  requestChannel: (obj: any) => ax.post("/reports/channel", obj),
};
