"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import * as icons from "@/lib/icons";
import {
  loadLiveTranslationsSettingDialog,
  preloadOnIntent,
  useLoadedModule,
  useWarmWhenSettled,
} from "@/lib/lazy";

// The TL panel's settings button. Its dialog's code is warmed once the page settles (only where
// the TL panel is shown), and opens once its code is there.
export function LiveTranslationsSetting() {
  const t = useTranslations();
  const [dialog, setDialog] = useState(false);
  useWarmWhenSettled(loadLiveTranslationsSettingDialog);
  const loaded = useLoadedModule(loadLiveTranslationsSettingDialog, dialog);
  return (
    <div className="relative inline-flex">
      <Button
        variant="ghost"
        size="icon-sm"
        title={t("views.watch.chat.TLSettingsTitle")}
        onClick={() => setDialog(!dialog)}
        {...preloadOnIntent(loadLiveTranslationsSettingDialog)}
      >
        <icons.Settings className="size-4" />
      </Button>
      {loaded ? (
        <loaded.LiveTranslationsSettingDialog open={dialog} onOpenChange={setDialog} />
      ) : null}
    </div>
  );
}
