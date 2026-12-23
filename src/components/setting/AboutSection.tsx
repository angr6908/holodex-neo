"use client";

import { useTranslations } from "next-intl";
import { use, useEffect, useState } from "react";
import { MoreMessages } from "@/components/app/MoreMessages";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { api } from "@/lib/api";
import dayjs from "dayjs";
import { formatCount, formatNumber } from "@/lib/functions";
import {
  BookOpen,
  Bookmark,
  DiscordIcon,
  GithubIcon,
  GripVertical,
  MoreVertical,
  Puzzle,
  Share,
  XIcon,
} from "@/lib/icons";
import { loadAboutMessages } from "@/lib/lazy";
import { useAppState } from "@/lib/store";
import { formatRelativeTime, intlLocale } from "@/lib/time";

const NBSP = "\u00a0";

// When the running code was last changed: its commit's date, read at build time (next.config.ts).
const CODE_UPDATED = process.env.CODE_UPDATED;

// Drag-to-bookmarks script that opens the current YouTube video on Holodex. React 19 replaces
// `javascript:` hrefs with a stub, so it is set on the DOM node instead of through props.
const BOOKMARKLET_HREF =
  "javascript:(function(){var v=new%20URLSearchParams(window.location.search).get('v');v&&(window.location.href='https://holodex.net/watch/'+v)})()";
const setBookmarkletHref = (node: HTMLAnchorElement | null) => {
  node?.setAttribute("href", BOOKMARKLET_HREF);
};

// Holodex's totals, requested as this module loads: it loads as the Settings popover opens (see
// MainNav), well before a press on this tab, so the tab draws with them.
let loadedStats: any = null;
const statsRequest =
  typeof window === "undefined"
    ? Promise.resolve(null)
    : api.stats().then(
        ({ data }) => (loadedStats = data),
        () => null,
      );

// The totals as one strip, a column each: a small label over the number (compact from 100K, as
// YouTube counts), what came in lately on hover. Each column keeps its size while they load (a
// blank line in its place), so they fill in moving nothing; drawn as they are, not counted up.
function Stats() {
  const t = useTranslations();
  const lang = useAppState().settings.lang;
  const [stats, setStats] = useState<any>(() => loadedStats);
  useEffect(() => {
    if (!stats) void statsRequest.then((data) => data && setStats(data));
  }, [stats]);
  const s = stats?.statistics ?? null;
  const count = (n?: number) =>
    (n || 0) < 100_000 ? formatNumber(n || 0, lang) : formatCount(n, lang);
  const lately = (n: number | undefined, since: string) =>
    s ? `+${formatNumber(n || 0, lang)} ${since}` : undefined;
  const cells = [
    {
      key: "vtubers",
      value: s?.channelCount.vtuber,
      lately: lately(s?.monthlyChannels.vtuber, t("about.stats.lastMonth")),
    },
    {
      key: "subbers",
      value: s?.channelCount.subber,
      lately: lately(s?.monthlyChannels.subber, t("about.stats.lastMonth")),
    },
    {
      key: "videos",
      value: s?.totalVideos.count,
      lately: lately(s?.dailyVideos.count, t("about.stats.yesterday")),
    },
    { key: "songs", value: s?.totalSongs.count, lately: undefined },
  ];
  return (
    <dl className="grid grid-cols-4 divide-x text-center">
      {cells.map((cell) => (
        <div key={cell.key} className="flex min-w-0 flex-col gap-0.5 px-1" title={cell.lately}>
          <dt className="text-xs leading-4 break-words hyphens-auto text-muted-foreground first-letter:uppercase">
            {t(`about.stats.${cell.key}`)}
          </dt>
          <dd className="text-base leading-6 font-medium tabular-nums text-foreground">
            {s ? count(cell.value) : NBSP}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// Where to find Holodex: one row of icons, each named on hover and to screen readers.
function Links() {
  const t = useTranslations();
  const links = [
    { name: "X (@holodex)", href: "https://x.com/holodex", icon: XIcon },
    { name: "Discord", href: "https://discord.gg/jctkgHBt4b", icon: DiscordIcon },
    { name: "GitHub", href: "https://github.com/RiceCakess/Holodex", icon: GithubIcon },
    { name: t("about.links.docs"), href: "https://docs.holodex.net/", icon: BookOpen },
    { name: t("about.links.extension"), href: "https://holodex.net/extension", icon: Puzzle },
  ];
  return (
    <div className="grid grid-cols-6 gap-2">
      {links.map((item) => (
        <Button
          key={item.href}
          variant="outline"
          size="icon"
          className="w-full"
          title={item.name}
          aria-label={item.name}
          nativeButton={false}
          render={<a href={item.href} target="_blank" rel="noopener noreferrer" />}
        >
          <item.icon />
        </Button>
      ))}
      <BookmarkletHelp />
    </div>
  );
}

// The bookmarklet's button opens how to use it: two numbered steps, the first with the bookmarklet
// itself to drag (its text is the bookmark's name) and how to show a hidden bookmarks bar, in this
// device's keys. Pressed here, the bookmarklet would do nothing: no YouTube video is on this page.
function BookmarkletHelp() {
  const t = useTranslations();
  const name = t("about.bookmarklet.title");
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);
  const keys = mac ? ["⌘", "⇧", "B"] : ["Ctrl", "Shift", "B"];
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button variant="outline" size="icon" className="w-full" title={name} aria-label={name} />
        }
      >
        <Bookmark />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-4">
        <PopoverHeader>
          <PopoverTitle>{t("about.bookmarklet.openYoutube")}</PopoverTitle>
        </PopoverHeader>
        {/* Japanese wraps between phrases, not inside words (other languages are unaffected). */}
        <ol className="space-y-4 [word-break:auto-phrase]">
          <li className="flex gap-3">
            <StepNumber n={1} />
            <div className="min-w-0 flex-1 space-y-2.5">
              <p className="text-sm leading-5 text-foreground">{t("about.bookmarklet.drag")}</p>
              <a
                ref={setBookmarkletHref}
                href="#about"
                draggable
                onClick={(e) => e.preventDefault()}
                className={buttonVariants({
                  variant: "outline",
                  className: "w-full cursor-grab justify-start border-dashed",
                })}
              >
                <GripVertical className="text-muted-foreground" />
                <Bookmark />
                Holodex
              </a>
              <p className="text-xs leading-5 text-muted-foreground">
                {t.rich("about.bookmarklet.showBar", {
                  keys: () => (
                    <KbdGroup>
                      {keys.map((key) => (
                        <Kbd key={key}>{key}</Kbd>
                      ))}
                    </KbdGroup>
                  ),
                })}
              </p>
            </div>
          </li>
          <li className="flex gap-3">
            <StepNumber n={2} />
            <p className="text-sm leading-5 text-foreground">{t("about.bookmarklet.use")}</p>
          </li>
        </ol>
      </PopoverContent>
    </Popover>
  );
}

// A step's number, as a badge (the list itself numbers the steps for screen readers).
function StepNumber({ n }: { n: number }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-xs leading-none font-medium text-primary-foreground"
    >
      {n}
    </span>
  );
}

// The panel, with its messages (see loadAboutSection), which loaded with its code.
export function AboutSection() {
  return (
    <MoreMessages messages={use(loadAboutMessages())}>
      <AboutContent />
    </MoreMessages>
  );
}

// Laid out for the popover (at most 26rem wide), as the Settings tab beside it: totals, links,
// the questions people ask, then when the code was last updated.
function AboutContent() {
  const t = useTranslations();
  return (
    <div id="about" className="space-y-6 p-4 sm:p-5">
      <div className="space-y-4">
        <Stats />
        <Links />
      </div>
    <Accordion multiple>
        <Faq title={t("about.faq.ytchatHeader")}>
          {t("about.faq.ytchatContent")}
          <br />
          <a href="https://support.mozilla.org/en-US/kb/third-party-cookies-firefox-tracking-protection?redirectslug=disable-third-party-cookies">
            {t("about.faq.ytchatFirefox")}
          </a>
        </Faq>
        <Faq title={t("about.faq.autoplayHeader")}>
          <p>{t("about.faq.autoplayContent")}</p>
          <p className="mt-2 flex gap-4">
            <a
              href="https://support.apple.com/guide/safari/ibrw29c6ecf8/mac"
              target="_blank"
              rel="noopener noreferrer"
            >
              Safari
            </a>
            <a
              href="https://support.mozilla.org/en-US/kb/block-autoplay"
              target="_blank"
              rel="noopener noreferrer"
            >
              Firefox
            </a>
          </p>
        </Faq>
        <Faq title={t("about.faq.mobile.title")}>
          <p>{t("about.faq.mobile.content.summary")}</p>
          <ul className="mt-3 space-y-2 pl-5">
            <li>
              {t("about.faq.mobile.content.android.0")} <MoreVertical className="mx-1 size-4" />{" "}
              {t("about.faq.mobile.content.android.1")}
            </li>
            <li>
              {t("about.faq.mobile.content.ios.0")} <Share className="mx-1 size-4" />{" "}
              {t("about.faq.mobile.content.ios.1")}
            </li>
          </ul>
        </Faq>
        <Faq title={t("about.faq.favorite.disappear.title")}>
          {t("about.faq.favorite.contents.0")}
        </Faq>
        <Faq title={t("about.faq.subber.title")}>
          {t("about.faq.subber.contents.0")}{" "}
          <a href="https://forms.gle/xkN4w8fyPr6YTGfx6">{t("about.faq.subber.contents.1")}</a>{" "}
          {t("about.faq.subber.contents.2")}
        </Faq>
        <Faq title={t("about.faq.videoLinkage")}>{t("about.faq.videoLinkageContent")}</Faq>
        <Faq title={t("about.faq.quitHolodex")}>{t("about.faq.quitHolodexContent")}</Faq>
        <Faq title={t("about.faq.feedback.title")}>{t("about.faq.feedback.contents.0")}</Faq>
        <Faq title={t("about.faq.support.title")}>
          <div dangerouslySetInnerHTML={{ __html: t.raw("about.faq.support.contents.0") }} />
        </Faq>
        <Faq title={t("about.privacyPolicy")}>
          <PrivacyPolicy />
        </Faq>
        <Faq title={t("about.gdpr")}>
          {t("about.gdprContent")}{" "}
          <span className="font-normal text-foreground">{t("about.gdprDeletion")}</span>
        </Faq>
      </Accordion>
      <Signature />
    </div>
  );
}

// Signed off as an app's About screen is: the logo and name, and how long ago the running code
// was last changed (its date and time on hover), as cards say how long ago a video was.
function Signature() {
  const t = useTranslations();
  const lang = useAppState().settings.lang;
  // Never ahead of this device's clock, which may be behind the build's.
  const updated = CODE_UPDATED ? dayjs(Math.min(Date.parse(CODE_UPDATED), Date.now())) : null;
  return (
    <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
      <span className="flex items-center gap-2">
        <img
          src="/img/icons/uetchy_logo_morespace-84.png"
          width={16}
          height={16}
          className="size-4 object-contain"
          alt=""
        />
        <span className="font-brand text-sm font-semibold tracking-tight text-foreground">
          Holodex
        </span>
      </span>
      {updated ? (
        <time
          dateTime={CODE_UPDATED}
          title={new Intl.DateTimeFormat(intlLocale(lang, "date"), {
            dateStyle: "long",
            timeStyle: "short",
          }).format(updated.toDate())}
        >
          {t("about.updated", { time: formatRelativeTime(updated, lang) })}
        </time>
      ) : null}
    </div>
  );
}

function Faq({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <AccordionItem value={String(title)}>
      <AccordionTrigger>{title}</AccordionTrigger>
      <AccordionContent className="text-sm leading-6 text-muted-foreground [&_a]:font-medium [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4">
        {children}
      </AccordionContent>
    </AccordionItem>
  );
}

function PrivacyPolicy() {
  const t = useTranslations();
  return (
    <div className="space-y-4">
      <p>{t("about.privacy.content.intro")}</p>
      <div>
        <h4 className="text-base font-normal text-foreground">
          {t("about.privacy.firstParty.title")}
        </h4>
        <p className="mt-2">{t("about.privacy.firstParty.collection")}</p>
        <p className="mt-2">{t("about.privacy.firstParty.voluntary")}</p>
        <p className="mt-2">{t("about.privacy.firstParty.access")}</p>
        <p className="mt-2">{t("about.privacy.firstParty.limitedUse")}</p>
        <p className="mt-2">{t("about.privacy.firstParty.noPosting")}</p>
        <p className="mt-2">{t("about.privacy.firstParty.revoking")}</p>
        <p className="mt-2">{t("about.privacy.firstParty.changes")}</p>
      </div>
      <div>
        <h4 className="text-base font-normal text-foreground">
          {t("about.privacy.thirdParty.title")}
        </h4>
        <h5 className="mt-3 text-sm font-normal uppercase tracking-[0.18em] text-foreground">
          {t("about.privacy.thirdParty.analyticsTitle")}
        </h5>
        <p className="mt-2">{t("about.privacy.thirdParty.analyticsBody")}</p>
        <p className="mt-2">{t("about.privacy.thirdParty.analyticsUse")}</p>
        <h5 className="mt-3 text-sm font-normal uppercase tracking-[0.18em] text-foreground">
          {t("about.privacy.thirdParty.embedsTitle")}
        </h5>
        <p className="mt-2">{t("about.privacy.thirdParty.embedsBody")}</p>
        <p className="mt-2">{t("about.privacy.thirdParty.linksIntro")}</p>
        <h5 className="mt-3 text-sm font-normal uppercase tracking-[0.18em] text-foreground">
          {t("about.privacy.thirdParty.choicesTitle")}
        </h5>
        <p className="mt-2">{t("about.privacy.thirdParty.choicesBody")}</p>
        <h5 className="mt-3 text-sm font-normal uppercase tracking-[0.18em] text-foreground">
          {t("about.privacy.thirdParty.contactTitle")}
        </h5>
        <p className="mt-2">{t("about.privacy.thirdParty.contactBody")}</p>
        <p className="mt-2">{t("about.privacy.thirdParty.commitment")}</p>
        <div className="space-y-2">
          <a
            className="block text-primary underline underline-offset-4"
            href="https://policies.google.com/privacy"
          >
            {t("about.privacy.links.google")}
          </a>
          <a
            className="block text-primary underline underline-offset-4"
            href="https://www.twitch.tv/p/en/legal/privacy-notice/"
          >
            {t("about.privacy.links.twitch")}
          </a>
        </div>
      </div>
    </div>
  );
}
