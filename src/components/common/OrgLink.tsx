"use client";

import Link from "@/components/common/IntentLink";
import { startTransition } from "react";
import { useAppState } from "@/lib/store";

// A link to the home page's list of an org (`/?org=`). The click also selects the org, in the
// navigation's transition, so home renders with that org from its first frame instead of
// showing the previous one until RouteQueryRuntime applies the query.
export function OrgLink({
  org,
  ...props
}: { org: string } & Omit<React.ComponentProps<typeof Link>, "href">) {
  const app = useAppState();
  return (
    <Link
      {...props}
      href={`/?${new URLSearchParams({ org })}`}
      onClick={(e) => {
        props.onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
        const selected = app.orgs.find((o) => o.name === org);
        if (selected) startTransition(() => app.setCurrentOrg(selected));
      }}
    />
  );
}
