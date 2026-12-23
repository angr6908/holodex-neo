import { execSync } from "node:child_process";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

// When the code being built was last changed, for the About tab: its commit's date, or the build's
// time where git isn't there to ask.
function codeUpdated() {
  try {
    return execSync("git log -1 --format=%cI", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "";
  }
}

const apiBase = "https://holodex.net";

const withNextIntl = createNextIntlPlugin();

const nextConfig: NextConfig = {
  reactStrictMode: false,
  poweredByHeader: false,
  env: { CODE_UPDATED: codeUpdated() || new Date().toISOString() },
  // 16.3 generates AGENTS.md/CLAUDE.md on dev by default; opt out.
  agentRules: false,
  compiler: {
    removeConsole: { exclude: ["error"] },
  },
  experimental: {
    optimizePackageImports: ["dayjs"],
  },
  // Pages, and the responses client navigations load them from, may be kept by the browser but
  // never used without asking again (no-cache), where Next's default (no-store) keeps them out of
  // the back/forward cache: going back to the site from another one would rebuild the page
  // (request, render, hydrate) instead of showing it as it was. Every page is rendered per
  // request (they read the boot cookie), so none loses a CDN cache; files (a dot in the path),
  // Next's own and the API's keep theirs.
  async headers() {
    return [
      {
        source: "/:path((?!_next/|api/|i18n/)[^.]*)",
        headers: [{ key: "Cache-Control", value: "private, no-cache" }],
      },
    ];
  },
  async rewrites() {
    return [
      { source: "/stats.json", destination: `${apiBase}/stats.json` },
      { source: "/orgs.json", destination: `${apiBase}/orgs.json` },
    ];
  },
};

export default withNextIntl(nextConfig);
