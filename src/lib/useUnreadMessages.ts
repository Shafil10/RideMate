import { useEffect, useState } from "react";
import { fetchConversations } from "./api";

const POLL_MS = 8000;

// Unread-message count for the tab-bar badge. Polled rather than pushed — the app
// has no push channel — and paused while the app is in the background.
export function useUnreadMessages(token: string | null): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!token) {
      setCount(0);
      return;
    }
    let cancelled = false;
    const load = () => {
      if (document.hidden) return;
      fetchConversations(token)
        .then((data) => {
          if (!cancelled) setCount(data.unreadTotal);
        })
        .catch(() => {});
    };
    load();
    const interval = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", load);
    };
  }, [token]);

  return count;
}
