import { ALL_VTUBERS_ORG_ENTRY } from "@/lib/consts";
import { API_BASE_URL, API_HEADERS } from "@/lib/server/holodex";

// The list rarely changes; it is reloaded in the background once this old.
const MAX_AGE_MS = 60 * 60_000;
// A page waits at most this long for it.
const WAIT_MS = 1500;

let loaded: { at: number; orgs: any[] } | null = null;
let inflight: Promise<any[]> | null = null;

function reload() {
  inflight ??= fetch(`${API_BASE_URL}/statics/orgs.json`, {
    headers: API_HEADERS,
    signal: AbortSignal.timeout(8000),
  })
    .then((r) => {
      if (!r.ok) throw new Error(`orgs ${r.status}`);
      return r.json();
    })
    .then((data) => {
      const list = Array.isArray(data) ? data : Object.values(data || {});
      loaded = { at: Date.now(), orgs: [ALL_VTUBERS_ORG_ENTRY, ...list] };
      return loaded.orgs;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

// The org named `name`, as the client's org list has it (see the store's fetchOrgs), or null if
// there is none or the list can't be had in time.
export async function findOrg(name: string): Promise<any | null> {
  if (loaded && Date.now() - loaded.at > MAX_AGE_MS) reload().catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const orgs =
    loaded?.orgs ??
    (await Promise.race([
      reload().catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), WAIT_MS);
      }),
    ]));
  clearTimeout(timer);
  return orgs?.find((org) => org?.name === name) ?? null;
}
