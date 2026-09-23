import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { fetchConversations, type Conversation } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { Avatar, Skeleton, EmptyState } from "../../components/ui";
import NoRequestsIllustration from "../../components/illustrations/NoRequestsIllustration";
import { shortTime } from "../../lib/time";

const POLL_MS = 6000;

export default function MessagesPage() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const load = () => {
      if (document.hidden) return;
      fetchConversations(token)
        .then((data) => {
          if (cancelled) return;
          setConversations(data.conversations);
          setError(false);
        })
        .catch(() => {
          if (!cancelled) setError(true);
        });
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

  return (
    <div className="max-w-lg mx-auto pt-8 pb-28">
      <div className="px-5 mb-4">
        <h1 className="font-display text-2xl font-extrabold text-text">Messages</h1>
        <p className="text-text-muted text-sm mt-1">Chat or call the people you're riding with.</p>
      </div>

      {conversations === null ? (
        error ? (
          <p className="px-5 text-sm text-danger">Couldn't load your messages. Check your connection and try again.</p>
        ) : (
          <div className="flex flex-col gap-1 px-5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3 py-3">
                <Skeleton className="h-12 w-12" rounded="full" />
                <div className="flex-1 flex flex-col gap-2">
                  <Skeleton className="h-3.5 w-32" />
                  <Skeleton className="h-3 w-52" />
                </div>
              </div>
            ))}
          </div>
        )
      ) : conversations.length === 0 ? (
        <EmptyState
          illustration={<NoRequestsIllustration />}
          title="No conversations yet"
          subtitle="Once you join a ride — or someone joins yours — you can chat and call them from here."
        />
      ) : (
        <ul>
          {conversations.map((c) => {
            const unread = c.unreadCount > 0;
            const preview = c.lastMessage
              ? `${c.lastMessage.isMine ? "You: " : ""}${c.lastMessage.body}`
              : `${c.ride.origin} → ${c.ride.destination}`;
            return (
              <li key={`${c.rideId}:${c.otherUser.id}`}>
                <button
                  type="button"
                  onClick={() => navigate(`/messages/${c.rideId}/${c.otherUser.id}`)}
                  className="w-full flex items-center gap-3 px-5 py-3 text-left active:bg-slate-100"
                >
                  <Avatar name={c.otherUser.name} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={`truncate text-[15px] ${unread ? "font-extrabold text-text" : "font-semibold text-text"}`}>
                        {c.otherUser.name}
                      </span>
                      <span className={`shrink-0 text-[11px] ${unread ? "font-bold text-primary-dark" : "text-text-muted"}`}>
                        {shortTime(c.lastMessage?.createdAt ?? c.ride.departureTime)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <span className={`truncate text-sm ${unread ? "font-semibold text-text" : "text-text-muted"}`}>{preview}</span>
                      {unread && (
                        <span
                          aria-label={`${c.unreadCount} unread`}
                          className="shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-primary-dark text-white text-[11px] font-bold flex items-center justify-center"
                        >
                          {c.unreadCount > 9 ? "9+" : c.unreadCount}
                        </span>
                      )}
                    </div>
                    {c.lastMessage && (
                      <div className="truncate text-[11px] text-text-muted mt-0.5">
                        {c.ride.origin} → {c.ride.destination}
                      </div>
                    )}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
