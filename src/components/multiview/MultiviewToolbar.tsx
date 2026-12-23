"use client";

import {
  ChevronUp,
  ClipboardCheck,
  ClipboardPlus,
  type LucideIcon,
  Menu,
  MoreVertical,
  Share2,
} from "lucide-react";
import Link from "@/components/common/IntentLink";
import { useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMultiviewStore } from "@/lib/multiview-store";
import { encodeLayout } from "@/lib/mv-utils";
import { cn } from "@/lib/utils";

// `collapseBelow`: from 600px wide, the window width below which the button moves into More.
type ToolbarButton = {
  icon: LucideIcon;
  tooltip: string;
  onClick: () => void;
  collapseBelow?: 960 | 1264;
};

// Labels a toolbar icon button with a tooltip. `render` is the button, or a popover trigger
// rendering one; `children` is its icon.
export function ToolbarTooltip({
  label,
  render,
  children,
}: {
  label: string;
  render: React.ReactElement;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={render}>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function MultiviewToolbar({
  buttons = [],
  onCollapse,
  children,
  left,
  extraButtons,
}: {
  buttons?: readonly ToolbarButton[];
  onCollapse?: () => void;
  children?: React.ReactNode;
  left?: React.ReactNode;
  extraButtons?: React.ReactNode;
}) {
  const t = useTranslations();
  const store = useMultiviewStore();
  const [shareDialog, setShareDialog] = useState(false);
  const [collapsedMenuOpen, setCollapsedMenuOpen] = useState(false);
  const [navMenuOpen, setNavMenuOpen] = useState(false);
  const [doneCopy, setDoneCopy] = useState(false);
  // Which of the buttons show in the row is up to CSS, so the toolbar the server renders without
  // knowing the width already shows the ones it will keep: from 600px wide, the buttons'
  // breakpoints; below, where the buttons have a row of their own, the room they have (see the
  // data-mv-* rules in globals.css). More holds the ones the row doesn't show, found as it opens.
  const groupRef = useRef<HTMLDivElement>(null);
  const [menuButtons, setMenuButtons] = useState<readonly ToolbarButton[]>([]);
  const widestCollapse = Math.max(0, ...buttons.map((button) => button.collapseBelow ?? 0));
  const openMoreMenu = (open: boolean) => {
    if (open) {
      const group = groupRef.current;
      setMenuButtons(
        buttons.filter(
          (_, i) => !group?.querySelector(`[data-mv-slot="${i}"]`)?.getClientRects().length,
        ),
      );
    }
    setCollapsedMenuOpen(open);
  };
  const exportURL = useMemo(() => {
    if (!shareDialog || typeof window === "undefined") return "";
    const layoutParam = `/${encodeURIComponent(encodeLayout({ layout: store.layout, contents: store.layoutContent, includeVideo: true }))}`;
    return `${window.origin}/multiview${layoutParam}`;
  }, [shareDialog, store.layout, store.layoutContent]);
  const navItems = [
    { to: "/", label: t("component.mainNav.home") },
    { to: "/library", label: t("component.mainNav.library") },
    { to: "/search", label: t("component.search.searchLabel") },
  ];

  function startCopyToClipboard(txt: string) {
    navigator.clipboard
      ?.writeText(txt)
      .then(() => {
        setDoneCopy(true);
        setTimeout(() => setDoneCopy(false), 1200);
        setTimeout(() => setShareDialog(false), 200);
      })
      .catch(console.error);
  }
  function handleCollapsedButton(button: ToolbarButton) {
    setCollapsedMenuOpen(false);
    button.onClick();
  }
  return (
    <div className="relative z-20 border-b bg-background px-3">
      {/* Below 600px the left side (the live strip) takes a full row under the buttons, rather
          than the sliver they leave beside them. */}
      <div className="flex min-h-14 flex-wrap items-center gap-x-2 gap-y-1 py-1">
        <div className="shrink-0 self-center">
          <Popover open={navMenuOpen} onOpenChange={setNavMenuOpen}>
            <ToolbarTooltip
              label={t("views.multiview.openNavigation")}
              render={
                <PopoverTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t("views.multiview.openNavigation")}
                    />
                  }
                />
              }
            >
              <Menu />
            </ToolbarTooltip>
            <PopoverContent align="start" sideOffset={8} className="w-auto min-w-[14rem] p-2">
              {navItems.map((item) => (
                <Button
                  key={item.to}
                  nativeButton={false}
                  variant="ghost"
                  render={<Link href={item.to} onClick={() => setNavMenuOpen(false)} />}
                >
                  {item.label}
                </Button>
              ))}
            </PopoverContent>
          </Popover>
        </div>
        <div className="flex min-w-0 flex-1 items-center self-stretch max-[600px]:order-last max-[600px]:basis-full">
          {left || children}
        </div>
        {/* Below 600px the buttons fill the row beside the navigation menu. */}
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 self-center max-[600px]:flex-1">
          {extraButtons}
          <div
            ref={groupRef}
            data-mv-overflow={buttons.length}
            className="flex min-w-0 items-center justify-end gap-2 max-[600px]:flex-1"
          >
            {buttons.map((button, i) => (
              <ToolbarTooltip
                key={button.tooltip}
                label={button.tooltip}
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={button.tooltip}
                    onClick={button.onClick}
                    data-mv-slot={i}
                    // From 600px; below, the room decides.
                    className={cn(
                      button.collapseBelow === 960 && "min-[600px]:max-[960px]:hidden",
                      button.collapseBelow === 1264 && "min-[600px]:max-[1264px]:hidden",
                    )}
                  />
                }
              >
                <button.icon />
              </ToolbarTooltip>
            ))}
            {/* Only from 960px wide: the room below 600px is counted for the buttons and More. */}
            <Popover open={shareDialog} onOpenChange={setShareDialog}>
              <ToolbarTooltip
                label={t("views.multiview.shareLayout")}
                render={
                  <PopoverTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("views.multiview.shareLayout")}
                        className="max-[960px]:hidden"
                      />
                    }
                  />
                }
              >
                <Share2 />
              </ToolbarTooltip>
              <PopoverContent align="end" sideOffset={8} className="w-[min(80vw,24rem)]">
                <div className="relative flex items-center">
                  <Input readOnly value={exportURL} className="pr-10" />
                  <div className="absolute right-1.5 top-1/2 -translate-y-1/2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t("component.common.copyToClipboard")}
                      onClick={() => startCopyToClipboard(exportURL)}
                    >
                      {doneCopy ? <ClipboardCheck /> : <ClipboardPlus />}
                    </Button>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
            {buttons.length ? (
              <Popover open={collapsedMenuOpen} onOpenChange={openMoreMenu}>
                <ToolbarTooltip
                  label={t("component.common.moreActions")}
                  render={
                    <PopoverTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t("component.common.moreActions")}
                          data-mv-more
                          // From 600px, only while it holds a button.
                          className={cn(
                            widestCollapse === 0 && "min-[600px]:hidden",
                            widestCollapse === 960 && "min-[960px]:hidden",
                            widestCollapse === 1264 && "min-[1264px]:hidden",
                          )}
                        />
                      }
                    />
                  }
                >
                  <MoreVertical />
                </ToolbarTooltip>
                <PopoverContent align="end" sideOffset={8} className="w-auto min-w-[15rem] p-2">
                  {menuButtons.map((button) => (
                    <Button
                      key={button.tooltip}
                      type="button"
                      variant="ghost"
                      onClick={() => handleCollapsedButton(button)}
                    >
                      <button.icon />
                      <span>{button.tooltip}</span>
                    </Button>
                  ))}
                </PopoverContent>
              </Popover>
            ) : null}
          </div>
          <ToolbarTooltip
            label={t("views.multiview.collapseToolbar")}
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("views.multiview.collapseToolbar")}
                onClick={onCollapse}
              />
            }
          >
            <ChevronUp />
          </ToolbarTooltip>
        </div>
      </div>
    </div>
  );
}
