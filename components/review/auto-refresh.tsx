"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Re-fetches the page's server data every `intervalMs` so emails picked up
 * by the Gmail script appear without a manual reload. router.refresh()
 * keeps client state, so an open Approve dialog keeps what was typed in it.
 * Paused while the tab is hidden; refreshes at once when it comes back.
 */
export function AutoRefresh({ intervalMs }: { intervalMs: number }) {
  const router = useRouter();

  React.useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = setInterval(refreshIfVisible, intervalMs);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [router, intervalMs]);

  return null;
}

/** Re-fetches the page now; spins until the fresh data has rendered. */
export function RefreshButton() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  return (
    <Button variant="outline" disabled={pending} onClick={() => startTransition(() => router.refresh())}>
      <RefreshCw className={cn("size-4", pending && "animate-spin")} strokeWidth={1.75} />
      {pending ? "Refreshing…" : "Refresh"}
    </Button>
  );
}
