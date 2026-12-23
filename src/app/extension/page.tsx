"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { GithubIcon } from "@/lib/icons";

type ExtensionPromoCardProps = {
  // The screenshot's pixel size, so its space is kept while it loads and nothing below it jumps.
  screenshot: { src: string; alt: string; width: number; height: number };
  icon: { src: string; alt: string };
  title: string;
  featuresLabel: string;
  features: string[];
  children: ReactNode;
};

export default function ExtensionPage() {
  const t = useTranslations();
  useEffect(() => {
    document.title = `${t("views.extension.title")} - Holodex`;
  }, [t]);

  return (
    <div className="mx-auto min-h-screen w-full max-w-6xl px-3 pb-10 pt-(--nav-total-height,120px) sm:px-5 flex flex-col gap-6">
      <ExtensionPromoCard
        screenshot={{
          src: "/img/holodex-plus/holodex-plus-screenshot.webp",
          alt: "Holodex Plus screenshot",
          width: 1170,
          height: 660,
        }}
        icon={{ src: "/img/holodex-plus/holodex-plus-icon.png", alt: "Holodex Plus" }}
        title={t("views.extension.title")}
        featuresLabel={t("views.extension.features")}
        features={[
          t("views.extension.featureset.one"),
          t("views.extension.featureset.two"),
          t("views.extension.featureset.three"),
          t("views.extension.featureset.four"),
        ]}
      >
        <a
          href="https://chrome.google.com/webstore/detail/holodex-plus/mjcecbpccklceljomllkhilglcdcncbh"
          title={t("views.extension.chromeWebstore")}
          className="inline-flex"
        >
          <img
            src="/img/holodex-plus/chrome-webstore.png"
            width={206}
            height={58}
            alt={t("views.extension.chromeWebstore")}
            className="h-[50px] w-auto max-w-[180px] rounded-xl object-contain"
          />
        </a>
        <a
          href="https://addons.mozilla.org/firefox/addon/holodex-plus/"
          title={t("views.extension.firefoxExtension")}
          className="inline-flex"
        >
          <img
            src="/img/holodex-plus/firefox-amo.png"
            width={172}
            height={60}
            alt={t("views.extension.firefoxAddons")}
            className="h-[50px] w-auto max-w-[145px] rounded-xl object-contain"
          />
        </a>
        <Button
          nativeButton={false}
          render={
            <a
              target="_blank"
              href="https://github.com/HolodexNet/Holodex-Plus"
              title={t("views.extension.githubDownload")}
              rel="noopener"
            />
          }
          className="h-[50px] px-4"
        >
          <GithubIcon className="size-5" />
          {t("views.extension.installFromGithubPrefix")}
          <br />
          GitHub{t("views.extension.installFromGithubSuffix")}
        </Button>
      </ExtensionPromoCard>

      <ExtensionPromoCard
        screenshot={{
          src: "/img/raycast/raycast-screenshot.webp",
          alt: "Raycast extension screenshot",
          width: 1200,
          height: 750,
        }}
        icon={{
          src: "/img/raycast/raycast-extension-icon.png",
          alt: "Raycast",
        }}
        title={t("views.extension.raycast.title")}
        featuresLabel={t("views.extension.features")}
        features={[
          t("views.extension.raycast.features.live"),
          t("views.extension.raycast.features.archives"),
          t("views.extension.raycast.features.clips"),
          t("views.extension.raycast.features.channels"),
        ]}
      >
        <Button
          nativeButton={false}
          render={
            <a
              target="_blank"
              href="https://www.raycast.com/uetchy/holodex"
              title={t("views.extension.raycastStore")}
              rel="noopener"
            />
          }
          className="h-[50px] px-4"
        >
          <img
            src="/img/raycast/raycast-icon.png"
            alt="Raycast"
            className="mr-2 h-8 w-8 rounded-md"
          />
          {t("views.extension.raycast.getItOnPrefix")}
          <br />
          Raycast Store{t("views.extension.raycast.getItOnSuffix")}
        </Button>
        <Button
          nativeButton={false}
          render={
            <a
              target="_blank"
              href="https://github.com/HolodexNet/raycast-holodex"
              title={t("views.extension.downloadSourceCode")}
              rel="noopener"
            />
          }
          className="h-[50px] px-4"
        >
          <GithubIcon className="size-5" />
          {t("views.extension.installFromGithubPrefix")}
          <br />
          GitHub{t("views.extension.installFromGithubSuffix")}
        </Button>
      </ExtensionPromoCard>
    </div>
  );
}

function ExtensionPromoCard({
  screenshot,
  icon,
  title,
  featuresLabel,
  features,
  children,
}: ExtensionPromoCardProps) {
  return (
    <Card className="overflow-hidden p-0">
      <div className="grid gap-0 md:grid-cols-2">
        <div className="border-b p-4 md:border-b-0 md:border-r md:p-6">
          {/* The screenshots fill most of the page: loaded first, with the styles, rather than
              queued behind them as images are, they and the page's smaller images are there by
              its first paint. */}
          <img
            fetchPriority="high"
            src={screenshot.src}
            alt={screenshot.alt}
            width={screenshot.width}
            height={screenshot.height}
            className="h-full w-full rounded-[calc(var(--radius)+4px)] object-cover"
          />
        </div>
        <CardContent className="p-4 md:p-6">
          <CardHeader className="mb-4 flex items-center gap-3 p-0">
            <img src={icon.src} alt={icon.alt} className="h-8 w-8 rounded-lg" />
            <CardTitle>{title}</CardTitle>
          </CardHeader>

          <div className="mb-2 text-lg font-medium">{featuresLabel}</div>
          <ul className="space-y-2 text-sm text-muted-foreground">
            {features.map((feature) => (
              <li key={feature}>{feature}</li>
            ))}
          </ul>

          <CardFooter className="mt-6 flex flex-wrap items-stretch justify-center gap-3 p-0 md:justify-start">
            {children}
          </CardFooter>
        </CardContent>
      </div>
    </Card>
  );
}
