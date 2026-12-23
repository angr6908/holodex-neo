import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Roboto } from "next/font/google";
import localFont from "next/font/local";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { AppProviders } from "@/components/app/AppProviders";
import { BootScript } from "@/components/app/BootScript";
import { LazyToaster } from "@/components/app/LazyToaster";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { TooltipProvider } from "@/components/ui/tooltip";
import { htmlLang } from "@/lib/consts";
import { sharedMessages } from "@/lib/i18n-sections";
import { readBootState } from "@/lib/server/boot-state";
import { LEGACY_THEME_COLOR } from "@/lib/themes";
import { cn } from "@/lib/utils";

const geistSans = localFont({
  src: "./fonts/GeistVF.woff2",
  variable: "--font-geist",
  weight: "100 900",
});
// Only a few inputs (API key, script editor) use the monospace face, so it isn't preloaded.
const geistMono = localFont({
  src: "./fonts/GeistMonoVF.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
  preload: false,
});

// Video-card titles are set in YouTube's title face and weight (see .video-card-title). Its Latin
// file is small and preloaded, so it is there before any title draws.
const roboto = Roboto({
  weight: "500",
  subsets: ["latin"],
  variable: "--font-roboto",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://www.holodex.net"),
  title: "Holodex",
  description:
    "Catch collabs and streams with Multiview, find clips, and listen to music, karaoke, and covers from your favorite VTubers.",
  applicationName: "Holodex",
  appleWebApp: { capable: true, title: "Holodex", statusBarStyle: "default" },
  icons: { icon: "/favicon.ico", apple: "/img/icons/apple-touch-icon-152x152.png" },
  openGraph: {
    type: "website",
    title: "Holodex",
    description:
      "Catch collabs and streams with Multiview, find clips, and listen to music, karaoke, and covers from your favorite VTubers.",
    images: ["/img/intro-promo.jpg"],
    siteName: "HOLODEX",
  },
  twitter: {
    card: "summary_large_image",
    site: "@holodex",
    title: "Holodex",
    description:
      "Catch collabs and streams with Multiview, find clips, and listen to music, karaoke, and covers from your favorite VTubers.",
    images: ["/img/intro-promo.jpg"],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: LEGACY_THEME_COLOR,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { boot: initialBootState, homeState: initialHomeState } = await readBootState();
  const locale = await getLocale();
  return (
    <html
      lang={htmlLang(locale)}
      suppressHydrationWarning
      data-theme="holodex"
      className={cn(
        geistSans.variable,
        geistMono.variable,
        roboto.variable,
        "dark font-sans [color-scheme:dark]",
      )}
    >
      <head suppressHydrationWarning>
        <link rel="preconnect" href="https://holodex.net" />
        <link rel="preconnect" href="https://i.ytimg.com" />
        <link rel="preconnect" href="https://www.youtube.com" />
        <link rel="dns-prefetch" href="https://i.ytimg.com" />
        <link rel="dns-prefetch" href="https://yt3.ggpht.com" />
        <link rel="dns-prefetch" href="https://static-cdn.jtvnw.net" />
        <BootScript />
      </head>
      <body
        className="bg-background pt-[env(safe-area-inset-top)] text-foreground"
        suppressHydrationWarning
      >
        <noscript>
          <Alert>
            <AlertDescription>
              This site requires JavaScript. Enable JavaScript to continue.
            </AlertDescription>
          </Alert>
        </noscript>
        <TooltipProvider>
          <NextIntlClientProvider messages={sharedMessages(await getMessages())}>
            <AppProviders
              initialBootState={initialBootState}
              initialHomeState={initialHomeState}
              serverNow={Date.now()}
            >
              {children}
              <LazyToaster />
            </AppProviders>
          </NextIntlClientProvider>
        </TooltipProvider>
      </body>
    </html>
  );
}
