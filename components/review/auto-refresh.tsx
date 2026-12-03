"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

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
