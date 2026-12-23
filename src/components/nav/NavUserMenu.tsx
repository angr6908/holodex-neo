"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Avatar, AvatarImage } from "@/components/ui/avatar";
import { PopoverContent } from "@/components/ui/popover";
import { api } from "@/lib/api";
import { consumeOpenUserMenuRequest, OPEN_USER_MENU_EVENT } from "@/lib/browser";
import { ALL_VTUBERS_ORG } from "@/lib/consts";
import { useHostname } from "@/lib/hooks";
import { LogIn } from "@/lib/icons";
import { loadNavUserPanels, useLoadedModule } from "@/lib/lazy";
import { useAppState } from "@/lib/store";

const DISCORD_CLIENT_ID = "793619250115379262";

function isAllowedOAuthHost() {
  const hostname = window.location.hostname;
  return hostname === "localhost" || hostname.endsWith("holodex.net");
}

function resolveDiscordRedirectUri() {
  if (window.location.hostname === "localhost" && window.location.port !== "8080")
    return "http://localhost:8080/login?service=discord";
  if (!isAllowedOAuthHost()) return "http://localhost:8080/login?service=discord";
  return `${window.location.origin}/login?service=discord`;
}

// The iCal feed starts from the selected org (none for "All Vtubers").
function calendarQueryFor(orgName: string) {
  return orgName !== ALL_VTUBERS_ORG ? [{ type: "org", text: orgName, value: orgName }] : false;
}

// Login/account menu for the nav. Its state lives here, outside the popup, so an in-progress
// username edit or manual Discord login survives closing and reopening the menu.
export function useNavUserMenu() {
  const router = useRouter();
  const t = useTranslations();
  const app = useAppState();
  const user = app.userdata?.user;
  const [menuOpen, setMenuOpen] = useState(false);
  // The menu opens once its panels' code is there, whole (see useLoadedModule).
  const panels = useLoadedModule(loadNavUserPanels, menuOpen);
  const [editingUsername, setEditingUsername] = useState(false);
  const [usernameInput, setUsernameInput] = useState("");
  const [showManualOAuth, setShowManualOAuth] = useState(false);
  const [manualOAuthUrl, setManualOAuthUrl] = useState("");
  const hostname = useHostname();
  const allowedOAuthHost = hostname === "localhost" || hostname.endsWith("holodex.net");
  const avatarUrl = `https://api.dicebear.com/7.x/shapes/svg?seed=${user?.id || "guest"}`;
  const apiKey = user?.api_key || "";

  useEffect(() => {
    if (consumeOpenUserMenuRequest()) setMenuOpen(true);
  }, []);

  useEffect(() => {
    function openMenu() {
      setMenuOpen(true);
    }
    window.addEventListener(OPEN_USER_MENU_EVENT, openMenu);
    return () => window.removeEventListener(OPEN_USER_MENU_EVENT, openMenu);
  }, []);

  function startUsernameEdit() {
    if (!user?.username) return;
    setUsernameInput(user.username);
    setEditingUsername(true);
  }
  function cancelUsernameEdit() {
    setEditingUsername(false);
    setUsernameInput(user?.username || "");
  }
  async function resetApiKey() {
    if (!apiKey || confirm(t("views.login.apikeyResetConfirm1"))) {
      if (apiKey && !confirm(t("views.login.apikeyResetConfirm2"))) {
        alert(t("views.login.apikeyResetNvm"));
        return;
      }
      try {
        await api.resetAPIKey(app.userdata.jwt);
        await app.loginVerify();
      } catch (e) {
        console.error("Failed to reset API key:", e);
      }
    }
  }
  async function copyApiKey() {
    if (apiKey) await navigator.clipboard.writeText(apiKey);
  }
  async function loginGoogle({ credential }: { credential: string }) {
    const resp = await api.login(app.userdata.jwt, credential, "google");
    app.setUser(resp.data);
    app.resetFavorites();
  }
  async function loginDiscord() {
    const redirectUri = resolveDiscordRedirectUri();
    const authUrl = `https://discord.com/api/oauth2/authorize?client_id=${DISCORD_CLIENT_ID}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=token&scope=identify`;
    if (isAllowedOAuthHost()) window.location.assign(authUrl);
    else {
      window.open(authUrl, "_blank");
      setShowManualOAuth(true);
      setManualOAuthUrl("");
    }
  }
  async function submitManualOAuth() {
    const callbackUrl = manualOAuthUrl.trim();
    if (!callbackUrl) return;
    try {
      const url = new URL(callbackUrl);
      const params = new URLSearchParams(url.hash.substring(1));
      const accessToken = params.get("access_token");
      if (accessToken) {
        const resp = await api.login(app.userdata.jwt, accessToken, "discord");
        app.setUser(resp.data);
        app.resetFavorites();
      }
    } catch (e) {
      console.error("Login failed:", e);
    }
    setShowManualOAuth(false);
    setManualOAuthUrl("");
  }
  async function saveUsername() {
    if (!editingUsername) return;
    setEditingUsername(false);
    try {
      const res: any = await api.changeUsername(app.userdata.jwt, usernameInput);
      if (res?.status === 200) app.loginVerify();
    } catch (e) {
      console.error(e);
    }
  }
  function handleLogout() {
    setMenuOpen(false);
    app.logout();
    router.push("/");
  }

  const userTag = user?.username ?? "";
  const triggerContent = user ? (
    <Avatar className="block size-full">
      <AvatarImage src={avatarUrl} alt={t("component.userMenu.userAvatar")} />
    </Avatar>
  ) : (
    <LogIn className="size-4" aria-hidden="true" />
  );
  const content = panels ? (
    <PopoverContent
      align="end"
      sideOffset={8}
      className={
        user ? "max-h-[80dvh] w-[min(92vw,20rem)] overflow-y-auto p-0" : "w-[min(92vw,18rem)] p-0"
      }
    >
      {!user ? (
        <panels.LoginPanel
          allowedOAuthHost={allowedOAuthHost}
          onGoogle={loginGoogle}
          onDiscord={loginDiscord}
          manualOAuth={
            showManualOAuth
              ? {
                  url: manualOAuthUrl,
                  onUrlChange: setManualOAuthUrl,
                  onSubmit: submitManualOAuth,
                  onCancel: () => {
                    setShowManualOAuth(false);
                    setManualOAuthUrl("");
                  },
                }
              : null
          }
        />
      ) : (
        <panels.AccountPanel
          user={user}
          profile={{
            avatarUrl,
            userTag,
            userPts: `${user.contribution_count || 0} pts`,
            editing: editingUsername,
            usernameInput,
            onUsernameInput: setUsernameInput,
            onStartEdit: startUsernameEdit,
            onSave: saveUsername,
            onCancel: cancelUsernameEdit,
            onLogout: handleLogout,
          }}
          linked={{ allowedOAuthHost, onGoogle: loginGoogle, onDiscord: loginDiscord }}
          apiKey={{ apiKey, onCopy: copyApiKey, onReset: resetApiKey }}
          calendarQuery={calendarQueryFor(app.currentOrg.name)}
        />
      )}
    </PopoverContent>
  ) : null;

  return {
    menuOpen: menuOpen && !!panels,
    setMenuOpen,
    triggerLabel: user ? userTag : "Login",
    triggerContent,
    content,
  };
}
