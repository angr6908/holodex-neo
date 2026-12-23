"use client";

import { CheckIcon, SearchIcon } from "lucide-react";
import * as React from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group";
import { cn } from "@/lib/utils";

// A list picked from with the keyboard, as cmdk's was, without cmdk: the app filters its lists
// itself, so all cmdk did was move a highlight and pick it, and it brought 21KB of compressed
// script (with the Radix dialog it bundles) to every page that has the org picker. Kept: its
// markup and attributes (the classes below select them), arrow keys, Home and End (or with Meta),
// Ctrl+N/J/P/K, Enter picking the highlighted item, the first item highlighted as the list opens
// and after each search, the pointer highlighting what it moves over, and separators hidden while
// searching. The highlight is set on the elements directly, so moving it renders nothing.
const ITEM = '[cmdk-item=""]:not([aria-disabled="true"])';
const SELECT_EVENT = "cmdk-item-select";

type CommandScope = {
  listId: string;
  root: React.RefObject<HTMLDivElement | null>;
  select: (item: Element | null, scroll?: boolean) => void;
  // The search, for the separators.
  search: { value: string; listeners: Set<() => void> };
  setSearch: (value: string) => void;
};
const CommandContext = React.createContext<CommandScope | null>(null);
const useCommand = () => React.useContext(CommandContext);

function Command({ className, onKeyDown, children, ...props }: React.ComponentProps<"div">) {
  const root = React.useRef<HTMLDivElement>(null);
  const listId = React.useId();
  const scope = React.useMemo<CommandScope>(() => {
    const search = { value: "", listeners: new Set<() => void>() };
    return {
      listId,
      root,
      search,
      setSearch(value) {
        if (value === search.value) return;
        search.value = value;
        for (const listener of search.listeners) listener();
      },
      select(item, scroll = false) {
        const el = root.current;
        if (!el) return;
        for (const each of el.querySelectorAll('[cmdk-item=""][aria-selected="true"]'))
          if (each !== item) {
            each.setAttribute("aria-selected", "false");
            each.setAttribute("data-selected", "false");
          }
        item?.setAttribute("aria-selected", "true");
        item?.setAttribute("data-selected", "true");
        for (const owner of el.querySelectorAll('[cmdk-input=""], [cmdk-list=""]'))
          if (item?.id) owner.setAttribute("aria-activedescendant", item.id);
          else owner.removeAttribute("aria-activedescendant");
        if (!scroll || !item) return;
        // The first item of a group brings its heading into view with it.
        const group = item.closest('[cmdk-group=""]');
        if (item.parentElement?.firstElementChild === item)
          group?.querySelector('[cmdk-group-heading=""]')?.scrollIntoView({ block: "nearest" });
        item.scrollIntoView({ block: "nearest" });
      },
    };
  }, [listId]);
  // The first item is highlighted as the list opens.
  React.useLayoutEffect(() => {
    scope.select(root.current?.querySelector(ITEM) ?? null);
  }, [scope]);

  function onKey(event: React.KeyboardEvent<HTMLDivElement>) {
    onKeyDown?.(event);
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const items = [...(root.current?.querySelectorAll(ITEM) ?? [])];
    const current = items.findIndex((item) => item.getAttribute("aria-selected") === "true");
    const move = (index: number) => {
      event.preventDefault();
      const item = items[index];
      if (item) scope.select(item, true);
    };
    const vim = event.ctrlKey && !event.altKey && !event.metaKey;
    switch (event.key) {
      case "n":
      case "j":
        if (vim) move(current + 1);
        break;
      case "ArrowDown":
        move(event.metaKey ? items.length - 1 : current + 1);
        break;
      case "p":
      case "k":
        if (vim) move(current - 1);
        break;
      case "ArrowUp":
        move(event.metaKey ? 0 : current - 1);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(items.length - 1);
        break;
      case "Enter":
        event.preventDefault();
        (items[current] ?? items[0])?.dispatchEvent(new Event(SELECT_EVENT));
        break;
    }
  }

  return (
    <CommandContext.Provider value={scope}>
      <div
        ref={root}
        tabIndex={-1}
        cmdk-root=""
        data-slot="command"
        className={cn(
          "flex size-full flex-col overflow-hidden rounded-xl! bg-popover p-1 text-popover-foreground",
          className,
        )}
        onKeyDown={onKey}
        {...props}
      >
        {children}
      </div>
    </CommandContext.Provider>
  );
}

function CommandDialog({
  title = "Command Palette",
  description = "Search for a command to run...",
  children,
  className,
  showCloseButton = false,
  ...props
}: Omit<React.ComponentProps<typeof Dialog>, "children"> & {
  title?: string;
  description?: string;
  className?: string;
  showCloseButton?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Dialog {...props}>
      <DialogHeader className="sr-only">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <DialogContent
        className={cn("top-1/3 translate-y-0 overflow-hidden rounded-xl! p-0", className)}
        showCloseButton={showCloseButton}
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}

function CommandInput({
  className,
  value,
  onValueChange,
  onChange,
  ...props
}: Omit<React.ComponentProps<"input">, "value"> & {
  value?: string;
  onValueChange?: (value: string) => void;
}) {
  const scope = useCommand();
  const [own, setOwn] = React.useState("");
  const search = value ?? own;
  // A new search highlights the first item of the list it leaves (laid out by now: the list
  // renders with the search, in the same commit).
  const searched = React.useRef(search);
  React.useLayoutEffect(() => {
    scope?.setSearch(search);
    if (searched.current === search) return;
    searched.current = search;
    scope?.select(scope.root.current?.querySelector(ITEM) ?? null);
  }, [scope, search]);
  return (
    <div data-slot="command-input-wrapper" className="p-1 pb-0">
      <InputGroup className="h-8! rounded-lg! border-input/30 bg-input/30 shadow-none! *:data-[slot=input-group-addon]:pl-2!">
        <input
          data-slot="command-input"
          cmdk-input=""
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded
          aria-controls={scope?.listId}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className={cn(
            "w-full text-sm outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
            className,
          )}
          value={search}
          onChange={(event) => {
            onChange?.(event);
            if (value === undefined) setOwn(event.target.value);
            onValueChange?.(event.target.value);
          }}
          {...props}
        />
        <InputGroupAddon>
          <SearchIcon className="size-4 shrink-0 opacity-50" />
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

function CommandList({
  className,
  "aria-label": label = "Suggestions",
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      id={useCommand()?.listId}
      role="listbox"
      tabIndex={-1}
      aria-label={label}
      cmdk-list=""
      data-slot="command-list"
      className={cn(
        "no-scrollbar max-h-72 scroll-py-1 overflow-x-hidden overflow-y-auto outline-none",
        className,
      )}
      {...props}
    />
  );
}

// Shown as given: the caller, which filters the list, knows when it is empty.
function CommandEmpty({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      role="presentation"
      cmdk-empty=""
      data-slot="command-empty"
      className={cn("py-6 text-center text-sm", className)}
      {...props}
    />
  );
}

function CommandGroup({
  className,
  heading,
  children,
  ...props
}: React.ComponentProps<"div"> & { heading?: React.ReactNode }) {
  const headingId = React.useId();
  return (
    <div
      role="presentation"
      cmdk-group=""
      data-slot="command-group"
      className={cn(
        "overflow-hidden p-1 text-foreground **:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:py-1.5 **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:text-muted-foreground",
        className,
      )}
      {...props}
    >
      {heading ? (
        <div cmdk-group-heading="" aria-hidden id={headingId}>
          {heading}
        </div>
      ) : null}
      <div cmdk-group-items="" role="group" aria-labelledby={heading ? headingId : undefined}>
        {children}
      </div>
    </div>
  );
}

const noSearch = { value: "", listeners: new Set<() => void>() };

// Hidden while there is a search, unless alwaysRender.
function CommandSeparator({
  className,
  alwaysRender = false,
  ...props
}: React.ComponentProps<"div"> & { alwaysRender?: boolean }) {
  const search = (useCommand() ?? { search: noSearch }).search;
  const searching = React.useSyncExternalStore(
    React.useCallback(
      (listener: () => void) => {
        search.listeners.add(listener);
        return () => search.listeners.delete(listener);
      },
      [search],
    ),
    () => search.value !== "",
    () => false,
  );
  if (searching && !alwaysRender) return null;
  return (
    <div
      role="separator"
      cmdk-separator=""
      data-slot="command-separator"
      className={cn("-mx-1 h-px bg-border", className)}
      {...props}
    />
  );
}

function CommandItem({
  className,
  children,
  value,
  disabled = false,
  onSelect,
  onClick,
  onPointerMove,
  ...props
}: Omit<React.ComponentProps<"div">, "onSelect"> & {
  value?: string;
  disabled?: boolean;
  onSelect?: (value: string) => void;
}) {
  const scope = useCommand();
  const id = React.useId();
  const ref = React.useRef<HTMLDivElement>(null);
  const pick = React.useEffectEvent(() => onSelect?.(value ?? ""));
  // Enter picks the highlighted item through this event (see Command).
  React.useEffect(() => {
    const el = ref.current;
    if (!el || disabled) return;
    const listener = () => {
      scope?.select(el);
      pick();
    };
    el.addEventListener(SELECT_EVENT, listener);
    return () => el.removeEventListener(SELECT_EVENT, listener);
  }, [scope, disabled]);
  return (
    <div
      ref={ref}
      id={id}
      role="option"
      cmdk-item=""
      data-value={value}
      // Moved by Command's select, on the element; React only sets where they start.
      aria-selected={false}
      data-selected={false}
      aria-disabled={disabled}
      data-disabled={disabled}
      data-slot="command-item"
      className={cn(
        "group/command-item relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none in-data-[slot=dialog-content]:rounded-lg! data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 hover:bg-muted hover:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      onPointerMove={(event) => {
        onPointerMove?.(event);
        if (!disabled && event.currentTarget.getAttribute("aria-selected") !== "true")
          scope?.select(event.currentTarget);
      }}
      onClick={(event) => {
        onClick?.(event);
        if (disabled) return;
        scope?.select(event.currentTarget);
        onSelect?.(value ?? "");
      }}
      {...props}
    >
      {children}
      <CheckIcon className="ml-auto opacity-0 group-has-data-[slot=command-shortcut]/command-item:hidden group-data-[checked=true]/command-item:opacity-100" />
    </div>
  );
}

function CommandShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="command-shortcut"
      className={cn(
        "ml-auto text-xs tracking-widest text-muted-foreground group-data-selected/command-item:text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
};
