"use client";

import { useTranslations } from "next-intl";
import {
  type ComponentProps,
  type CSSProperties,
  Fragment,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  CHAT_REPLAY_SHOWN,
  type ChatReplayMode,
  messagesUntil,
  photoSrcSet,
  type PreloadedImages,
  preloadMessageImages,
  type ReplayMessage,
  type ReplayRun,
} from "@/lib/chat-replay";
import { ArrowDown, ChevronDown, Wrench, YtChatIcon } from "@/lib/icons";
import { useAppState } from "@/lib/store";
import { useChatReplay } from "@/lib/use-chat-replay";
import { cn } from "@/lib/utils";

// How near the bottom (px) still counts as at it, so the chat keeps following.
const AT_BOTTOM_PX = 32;
// How the chat glides to new messages: what's left to go shrinks by e (63%) every this many ms, so
// most of the way in 200ms, slowing as it arrives; and new messages arriving on the way only move
// where it's going. From further than its height (the first messages, a seek) it doesn't glide.
const GLIDE_MS = 70;

// The newest rows' images load at once: lazy ones wait for layout, a frame or more, even when the
// image was fetched ahead (see preloadMessageImages). Older rows' (scrolled up out of sight, as
// after a seek or the first messages) load lazily, as they're scrolled near. Every size is set, so
// an image that comes late moves nothing.
const EAGER_ROWS = 40;
type Loading = "lazy" | undefined;

// A failed image is asked for again after a pause, this many times.
const IMAGE_RETRIES = 2;
const IMAGE_RETRY_MS = 3000;

// An image of the chat's: empty in its place while a failed one waits to be asked for again, and
// after the last try, rather than drawn broken.
function ChatImage({ className, ...props }: ComponentProps<"img">) {
  const [failures, setFailures] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!failed || failures > IMAGE_RETRIES) return;
    const timer = setTimeout(() => setFailed(false), IMAGE_RETRY_MS);
    return () => clearTimeout(timer);
  }, [failed, failures]);
  if (failed) return <span className={className} />;
  return (
    <img
      {...props}
      className={className}
      onError={() => {
        setFailures((n) => n + 1);
        setFailed(true);
      }}
    />
  );
}

function Runs({ runs, loading }: { runs: ReplayRun[]; loading: Loading }) {
  return runs.map((run, i) =>
    typeof run === "string" ? (
      <Fragment key={i}>{run}</Fragment>
    ) : (
      <ChatImage
        key={i}
        src={run.emoji}
        alt={run.alt}
        title={run.alt}
        loading={loading}
        className="mx-px inline-block size-[1.5em] align-middle"
      />
    ),
  );
}

function Photo({ url, size = 24, loading }: { url?: string; size?: 24 | 40; loading: Loading }) {
  const className = size === 24 ? "size-6 shrink-0 rounded-full" : "size-10 shrink-0 rounded-full";
  if (!url) return <span className={className} />;
  return (
    <ChatImage
      src={url}
      srcSet={photoSrcSet(url)}
      alt=""
      width={size}
      height={size}
      loading={loading}
      className={className}
    />
  );
}

// YouTube's handles start with "@"; the chat shows the name alone.
const authorName = (message: ReplayMessage) => message.author.replace(/^@/, "");

// Colored as YouTube does: the channel's owner, then moderators, then members (green).
function Author({ message, loading }: { message: ReplayMessage; loading: Loading }) {
  return (
    <span
      className={cn(
        "mr-1 font-medium",
        message.owner
          ? "rounded-sm bg-primary px-1 text-primary-foreground"
          : message.moderator
            ? "text-primary"
            : message.member
              ? "text-member"
              : "text-muted-foreground",
      )}
    >
      {authorName(message)}
      {message.verified ? " ✓" : null}
      {message.moderator ? <Wrench className="ml-0.5 inline size-3 align-baseline" /> : null}
      {message.member ? (
        <ChatImage
          src={message.member.badge}
          alt={message.member.label}
          title={message.member.label}
          loading={loading}
          className="ml-1 inline-block size-4 align-text-bottom"
        />
      ) : null}
    </span>
  );
}

// A Super Chat or sticker, in the colors YouTube gives it (by amount).
function PaidItem({ message, loading }: { message: ReplayMessage; loading: Loading }) {
  const colors = message.colors;
  const style = colors
    ? ({
        "--paid-header": colors.header,
        "--paid-header-text": colors.headerText,
        "--paid-body": colors.body,
        "--paid-body-text": colors.bodyText,
      } as CSSProperties)
    : undefined;
  return (
    <div className="mx-2 my-1 overflow-hidden rounded-lg" style={style}>
      <div className="flex items-center gap-3 bg-(--paid-header) px-3 py-2 text-(color:--paid-header-text)">
        <Photo url={message.photo} size={40} loading={loading} />
        <div className="min-w-0 flex-1">
          <div className="truncate opacity-80">{authorName(message)}</div>
          <div className="font-semibold">{message.amount}</div>
        </div>
        {message.sticker ? (
          <ChatImage src={message.sticker} alt="" loading={loading} className="size-14 shrink-0" />
        ) : null}
      </div>
      {message.runs.length ? (
        <div className="bg-(--paid-body) px-3 py-2 break-words text-(color:--paid-body-text)">
          <Runs runs={message.runs} loading={loading} />
        </div>
      ) : null}
    </div>
  );
}

// A new member, a membership milestone or gifted memberships.
function MemberItem({ message, loading }: { message: ReplayMessage; loading: Loading }) {
  return (
    <div className="mx-2 my-1 overflow-hidden rounded-lg border border-primary/30">
      <div className="flex items-center gap-3 bg-primary/10 px-3 py-2">
        <Photo url={message.photo} size={40} loading={loading} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{authorName(message)}</div>
          <div className="text-muted-foreground">{message.header}</div>
        </div>
      </div>
      {message.runs.length ? (
        <div className="px-3 py-2 break-words">
          <Runs runs={message.runs} loading={loading} />
        </div>
      ) : null}
    </div>
  );
}

const ReplayItem = memo(function ReplayItem({
  message,
  lazy,
}: {
  message: ReplayMessage;
  lazy: boolean;
}) {
  const loading: Loading = lazy ? "lazy" : undefined;
  if (message.kind === "superchat" || message.kind === "sticker")
    return <PaidItem message={message} loading={loading} />;
  if (message.kind === "membership" || message.kind === "gift")
    return <MemberItem message={message} loading={loading} />;
  return (
    <div className="flex items-start gap-2 px-2 py-1">
      <Photo url={message.photo} loading={loading} />
      <div className="min-w-0 leading-[1.35] break-words">
        <Author message={message} loading={loading} />
        <Runs runs={message.runs} loading={loading} />
      </div>
    </div>
  );
});

// The list's scrolling: following the newest messages (gliding to them) unless scrolled up to
// read, and keeping what's on screen in place as rows come and go. That by hand, not the browser's
// scroll anchoring: Safari has none, and its adjustments read as the user's scrolling.
// Until the rows fill the list, space above them keeps the newest at its bottom, as in YouTube's
// chat: the space stays while the list glides to new rows, then shrinks to what's still needed,
// with the scroll, so nothing moves and there's nothing to scroll at rest.
function useFollowingScroll(shown: ReplayMessage[]) {
  const list = useRef<HTMLDivElement | null>(null);
  const space = useRef<HTMLDivElement | null>(null);
  const rows = useRef<HTMLDivElement | null>(null);
  const [following, setFollowing] = useState(true);
  const followingNow = useRef(following);
  // Where this last put the scroll, to tell its own scrolling from the user's.
  const placed = useRef(0);
  const glide = useRef(0);
  // The newest row and its place in the list after the last change.
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const stopGlide = () => {
    cancelAnimationFrame(glide.current);
    glide.current = 0;
  };
  // The space the rows leave in the list: its height less theirs and its padding (not from its
  // scrollHeight, which is never less than its height).
  const spaceNeeded = (el: HTMLElement, box: HTMLElement) => {
    const style = getComputedStyle(el);
    const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    return Math.max(0, el.clientHeight - padding - box.offsetHeight);
  };
  // Shrinks the space to what's needed, scrolling up by as much: nothing on screen moves.
  const settle = () => {
    const el = list.current;
    const sp = space.current;
    const box = rows.current;
    if (!el || !sp || !box) return;
    const excess = sp.offsetHeight - spaceNeeded(el, box);
    if (excess <= 0) return;
    sp.style.height = `${sp.offsetHeight - excess}px`;
    el.scrollTop -= excess;
    placed.current = el.scrollTop;
    if (anchor.current) anchor.current.top -= excess;
  };
  const toBottom = (el: HTMLElement) => {
    el.scrollTop = el.scrollHeight;
    placed.current = el.scrollTop;
  };

  useLayoutEffect(() => {
    followingNow.current = following;
    const el = list.current;
    const sp = space.current;
    const box = rows.current;
    if (!el || !sp || !box) return;
    // Rows taken off the top move the rest up: scroll by as much, so nothing on screen moves.
    const before = anchor.current;
    if (before) {
      let i = shown.length - 1;
      while (i >= 0 && shown[i].id !== before.id) i--;
      const row = i >= 0 ? (box.children[i] as HTMLElement | undefined) : undefined;
      if (row) el.scrollTop += row.offsetTop - before.top;
    }
    // Fewer rows than before (another time, another replay): more space, so they sit at the
    // bottom. Never less here, which would push the rows up at once: see settle.
    const needed = spaceNeeded(el, box);
    if (needed > sp.offsetHeight) sp.style.height = `${needed}px`;
    const last = box.lastElementChild as HTMLElement | null;
    anchor.current = last && shown.length ? { id: shown.at(-1)!.id, top: last.offsetTop } : null;
    placed.current = el.scrollTop;
    if (!following) {
      settle();
      return;
    }
    const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
    if (gap <= 0) {
      settle();
      return;
    }
    if (gap > el.clientHeight || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      stopGlide();
      toBottom(el);
      settle();
      return;
    }
    if (glide.current) return;
    let then = performance.now();
    const step = (now: number) => {
      const left = el.scrollHeight - el.clientHeight - el.scrollTop;
      if (left <= 1) {
        toBottom(el);
        glide.current = 0;
        settle();
        return;
      }
      // At least a pixel a frame: scroll positions round, and a smaller step could stay put.
      el.scrollTop += Math.max(1, left * (1 - Math.exp(-Math.max(0, now - then) / GLIDE_MS)));
      placed.current = el.scrollTop;
      then = now;
      glide.current = requestAnimationFrame(step);
    };
    glide.current = requestAnimationFrame(step);
  }, [shown, following]);

  // A new height (the phone's keyboard, theater mode) keeps a following chat at its newest, with
  // the space for its new height.
  useEffect(() => {
    const el = list.current;
    const sp = space.current;
    const box = rows.current;
    if (!el || !sp || !box) return;
    const observer = new ResizeObserver(() => {
      const needed = spaceNeeded(el, box);
      if (needed > sp.offsetHeight) sp.style.height = `${needed}px`;
      if (followingNow.current) toBottom(el);
      if (!glide.current) settle();
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      stopGlide();
    };
  }, []);

  const onScroll = () => {
    const el = list.current;
    if (!el || Math.abs(el.scrollTop - placed.current) < 2) return;
    placed.current = el.scrollTop;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < AT_BOTTOM_PX;
    if (!atBottom) stopGlide();
    setFollowing(atBottom);
  };
  return { list, space, rows, following, onScroll, follow: () => setFollowing(true) };
}

// Each replay's name and description in the messages.
const modeKey = { top: "replayTop", live: "replayLive" } as const;

// A past stream's chat as it was at `currentTime`, following the video (see useChatReplay).
export function ArchiveChat({
  video,
  currentTime,
  enabled = true,
  className,
}: {
  video: Record<string, any>;
  currentTime: number;
  enabled?: boolean;
  className?: string;
}) {
  const t = useTranslations();
  const app = useAppState();
  const mode = app.settings.chatReplayMode;
  const { status, messages, retry } = useChatReplay(video, currentTime, enabled, mode);
  const end = messagesUntil(messages, currentTime * 1000);
  const shown = useMemo(
    () => messages.slice(Math.max(0, end - CHAT_REPLAY_SHOWN), end),
    [messages, end],
  );
  const { list, space, rows, following, onScroll, follow } = useFollowingScroll(shown);
  // The images of the messages still to come, as their window loads.
  const preloaded = useRef<PreloadedImages>(new Map());
  useEffect(() => {
    preloaded.current = preloadMessageImages(preloaded.current, messages.slice(end), true);
  }, [messages]);

  return (
    <Card
      className={cn(
        "relative box-border flex min-h-0 w-full flex-col gap-0 overflow-hidden p-0 text-sm",
        className,
      )}
    >
      <div className="flex items-center border-b px-1.5 py-1">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" className="gap-2 px-2" />}>
            {/* The toolbar's chat button's icon, so the panel reads as what it opened. */}
            <YtChatIcon className="text-muted-foreground" />
            <span className="font-medium">{t(`views.watch.chat.${modeKey[mode]}`)}</span>
            <ChevronDown className="text-muted-foreground" />
          </DropdownMenuTrigger>
          {/* YouTube's choice of replay, worded as its own. */}
          <DropdownMenuContent align="start" className="w-72">
            <DropdownMenuRadioGroup
              value={mode}
              onValueChange={(chatReplayMode: ChatReplayMode) =>
                app.patchSettings({ chatReplayMode })
              }
            >
              {(["top", "live"] as const).map((m) => (
                <DropdownMenuRadioItem key={m} value={m} closeOnClick>
                  <span className="flex flex-col gap-0.5">
                    <span>{t(`views.watch.chat.${modeKey[m]}`)}</span>
                    <span className="text-xs text-muted-foreground">
                      {t(`views.watch.chat.${modeKey[m]}Hint`)}
                    </span>
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div
        ref={list}
        onScroll={onScroll}
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain overflow-anchor-none scrollbar-on-hover py-1 pb-[env(safe-area-inset-bottom)]"
      >
        <div ref={space} aria-hidden />
        <div ref={rows}>
          {shown.map((message, i) => (
            <ReplayItem key={message.id} message={message} lazy={i < shown.length - EAGER_ROWS} />
          ))}
        </div>
      </div>
      {/* Under the header rather than centered: on phones the panel's height follows the page
          below it as that loads, and a centered message moved with it. */}
      {status === "unavailable" || status === "error" ? (
        <div className="absolute inset-x-0 top-16 flex flex-col items-center gap-2 px-6 text-center text-muted-foreground">
          {status === "error"
            ? t("views.watch.chat.replayError")
            : video?.topic_id === "membersonly"
              ? t("views.watch.chat.replayMembersOnly")
              : t("views.watch.chat.replayUnavailable")}
          {status === "error" ? (
            <Button variant="outline" size="sm" onClick={retry}>
              {t("views.watch.chat.retry")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {/* No spinner while a window loads: one swapped for its messages flickered (on screen
          0.1-2.2s in the sweep). The panel stays empty until they come, as at a stream's start. */}
      {!following && shown.length ? (
        <Button
          variant="secondary"
          size="icon-sm"
          className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-md"
          aria-label={t("views.watch.chat.jumpToLatest")}
          onClick={follow}
        >
          <ArrowDown />
        </Button>
      ) : null}
    </Card>
  );
}
