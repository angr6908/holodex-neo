import type { ReactNode } from "react";
import { type ApiSeed, CHANNEL_FRESH_MS, CHANNEL_STALE_MS, channelPath } from "@/lib/page-requests";
import { startApiSeed, within } from "@/lib/server/api-seed";
import { readBootState } from "@/lib/server/boot-state";
import { ChannelShell, ChannelWaiting } from "./channel-shell";
import { Awaiting } from "@/lib/server/in-hand";

const CHANNEL_ID = /^[\w-]+$/;

// The channel's header, around its tabs: a layout, so it stays while the tab or page changes.
// Opening the page loads the channel with it, and the page goes out once it has, so the first
// paint shows the channel. A client-side navigation waits for it in the browser (see
// ChannelShell).
export default async function ChannelLayout({
  params,
  children,
}: {
  params: Promise<{ id: string }>;
  children: ReactNode;
}) {
  const [{ id }, { isDocumentRequest }] = await Promise.all([params, readBootState()]);
  // A client-side navigation has no boundary: one would show its fallback in place of the page
  // being left while this one's scripts load.
  if (!isDocumentRequest || !CHANNEL_ID.test(id))
    return <ChannelShell navigated={!isDocumentRequest}>{children}</ChannelShell>;
  const seed = startApiSeed(channelPath(id), CHANNEL_FRESH_MS, CHANNEL_STALE_MS);
  return (
    <Awaiting data={[seed.data]} fallback={<ChannelWaiting />}>
      <LoadedChannel seed={seed}>{children}</LoadedChannel>
    </Awaiting>
  );
}

// The header with the channel, or, if its request failed or is slow, with the request for the
// browser to pick up.
async function LoadedChannel({ seed, children }: { seed: ApiSeed; children: ReactNode }) {
  const channel = await within(seed.data);
  return channel ? (
    <ChannelShell initialChannel={channel as Record<string, any>}>{children}</ChannelShell>
  ) : (
    <ChannelShell seed={seed}>{children}</ChannelShell>
  );
}
