import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Phone, Send } from "lucide-react";
import { fetchThread, sendMessage, type ChatMessage, type ChatThread } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { useCall } from "../../context/CallContext";
import { Avatar, Button, useToast } from "../../components/ui";
import { dayLabel } from "../../lib/time";
import { hapticTap } from "../../lib/haptics";

const POLL_MS = 3000;
const NEAR_BOTTOM_PX = 120;

const QUICK_REPLIES = ["I'm here 👋", "On my way", "Running 5 min late", "Where are you?", "Thank you!"];

interface DisplayMessage extends ChatMessage {
  pending?: boolean;
}

function timeOf(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export default function ChatPage() {
  const { rideId = "", userId = "" } = useParams();
  const navigate = useNavigate();
  const { token, user } = useAuth();
  const { openCallOptions } = useCall();
  const { showToast } = useToast();

  const [thread, setThread] = useState<Omit<ChatThread, "messages"> | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pending, setPending] = useState<DisplayMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const nearBottomRef = useRef(true);
  const firstScrollDoneRef = useRef(false);
  const tempIdRef = useRef(0);

  const isDriverMode = user?.defaultRole === "driver";
  const bubbleMine = isDriverMode ? "bg-driver" : "bg-primary-dark";

  const load = useCallback(() => {
    if (!token || document.hidden) return;
    fetchThread(rideId, userId, token)
      .then(({ messages: serverMessages, ...meta }) => {
        setThread(meta);
        setMessages(serverMessages);
        setLoadError(null);
      })
      .catch((err) => {
        // Transient failures shouldn't blow away a thread that's already on screen.
        setThread((current) => {
          if (!current) setLoadError(err instanceof Error ? err.message : "Couldn't load this chat.");
          return current;
        });
      });
  }, [token, rideId, userId]);

  useEffect(() => {
    load();
    const interval = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", load);
    };
  }, [load]);

  const all = useMemo<DisplayMessage[]>(() => {
    // A message that's been saved can appear in both lists for one render — the
    // send response and the next poll race — so the server copy wins.
    const known = new Set(messages.map((m) => m.id));
    return [...messages, ...pending.filter((p) => !known.has(p.id))];
  }, [messages, pending]);

  // Stick to the bottom for new messages if the reader was already there (or sent
  // the message themselves); leave them alone if they've scrolled up to re-read.
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el || all.length === 0) return;
    const last = all[all.length - 1];
    if (!firstScrollDoneRef.current) {
      el.scrollTop = el.scrollHeight;
      firstScrollDoneRef.current = true;
    } else if (nearBottomRef.current || last.isMine) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [all]);

  function handleScroll() {
    const el = scrollerRef.current;
    if (!el) return;
    nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
  }

  function resizeTextarea() {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }

  async function send(text: string) {
    const body = text.trim();
    if (!body || !token) return;

    const tempId = `tmp-${++tempIdRef.current}`;
    setPending((p) => [
      ...p,
      { id: tempId, body, senderId: user?.id ?? "", isMine: true, createdAt: new Date().toISOString(), readAt: null, pending: true },
    ]);
    setDraft("");
    requestAnimationFrame(resizeTextarea);
    hapticTap();

    try {
      const { message } = await sendMessage(rideId, userId, body, token);
      setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
    } catch (err) {
      // Put the text back so a dropped connection doesn't cost them their message.
      setDraft((current) => current || body);
      showToast(err instanceof Error ? err.message : "Couldn't send that — try again.", "error");
    } finally {
      setPending((p) => p.filter((m) => m.id !== tempId));
    }
  }

  function goBack() {
    if (window.history.state?.idx > 0) navigate(-1);
    else navigate("/messages", { replace: true });
  }

  const other = thread?.other;
  const lastMineId = useMemo(() => [...all].reverse().find((m) => m.isMine && !m.pending)?.id, [all]);

  return (
    <div className="fixed inset-0 z-20 flex flex-col bg-background">
      <header className="flex items-center gap-3 bg-card border-b border-border/60 px-3 pb-3 pt-[max(env(safe-area-inset-top),12px)]">
        <button type="button" onClick={goBack} aria-label="Back" className="h-10 w-10 flex items-center justify-center rounded-full text-text active:bg-slate-100">
          <ArrowLeft size={22} />
        </button>
        {other ? (
          <>
            <Avatar name={other.name} size="md" />
            <div className="min-w-0 flex-1">
              <div className="font-display font-bold text-[15px] text-text truncate">{other.name}</div>
              <div className="text-xs text-text-muted truncate">
                {thread.ride.origin} → {thread.ride.destination}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                hapticTap();
                openCallOptions({ rideId, userId, name: other.name, phone: other.phoneNumber });
              }}
              aria-label={`Call ${other.name}`}
              className={`h-11 w-11 shrink-0 rounded-full flex items-center justify-center text-white ${isDriverMode ? "bg-driver" : "bg-primary"}`}
            >
              <Phone size={19} />
            </button>
          </>
        ) : (
          <div className="flex-1 h-10 rounded-xl bg-slate-100 animate-pulse" />
        )}
      </header>

      {loadError && !thread ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-4 px-8 text-center">
          <p className="text-sm text-text-muted max-w-xs">{loadError}</p>
          <Button variant="outline" onClick={goBack}>
            Go back
          </Button>
        </div>
      ) : (
        <>
          <div ref={scrollerRef} onScroll={handleScroll} className="flex-1 overflow-y-auto px-4 py-4 flex flex-col">
            {thread && all.length === 0 ? (
              <div className="m-auto text-center max-w-xs">
                <div className="mx-auto mb-3 w-fit">
                  <Avatar name={thread.other.name} size="lg" />
                </div>
                <p className="font-display font-bold text-text">{thread.other.name}</p>
                <p className="text-sm text-text-muted mt-1">
                  You're matched on {thread.ride.origin} → {thread.ride.destination}. Say hello or share your pickup spot.
                </p>
              </div>
            ) : (
              all.map((m, i) => {
                const prev = all[i - 1];
                const next = all[i + 1];
                const newDay = !prev || dayLabel(prev.createdAt) !== dayLabel(m.createdAt);
                const groupStart = newDay || prev.isMine !== m.isMine;
                const groupEnd = !next || next.isMine !== m.isMine || dayLabel(next.createdAt) !== dayLabel(m.createdAt);
                return (
                  <Fragment key={m.id}>
                    {newDay && (
                      <div className="self-center my-3 rounded-full bg-slate-200/70 px-3 py-1 text-[11px] font-semibold text-slate-600">
                        {dayLabel(m.createdAt)}
                      </div>
                    )}
                    <div className={`flex flex-col ${m.isMine ? "items-end" : "items-start"} ${groupStart ? "mt-2" : "mt-0.5"}`}>
                      <div
                        className={`max-w-[78%] px-3.5 py-2 text-[15px] leading-snug whitespace-pre-wrap break-words ${
                          m.isMine
                            ? `${bubbleMine} text-white rounded-2xl ${groupEnd ? "rounded-br-md" : ""} ${m.pending ? "opacity-60" : ""}`
                            : `bg-card text-text border border-border/60 rounded-2xl ${groupEnd ? "rounded-bl-md" : ""}`
                        }`}
                      >
                        {m.body}
                      </div>
                      {groupEnd && (
                        <div className="mt-1 px-1 text-[11px] text-text-muted">
                          {m.pending ? "Sending…" : timeOf(m.createdAt)}
                          {m.id === lastMineId && m.readAt && <span className="font-semibold"> · Seen</span>}
                        </div>
                      )}
                    </div>
                  </Fragment>
                );
              })
            )}
          </div>

          <footer className="bg-card border-t border-border/60 px-3 pt-2 pb-[max(env(safe-area-inset-bottom),10px)]">
            {!draft.trim() && (
              <div className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1">
                {QUICK_REPLIES.map((reply) => (
                  <button
                    key={reply}
                    type="button"
                    onClick={() => send(reply)}
                    disabled={!thread}
                    className="shrink-0 rounded-full border border-border bg-white px-3.5 py-1.5 text-[13px] font-medium text-text active:bg-slate-100 disabled:opacity-50"
                  >
                    {reply}
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-end gap-2">
              <textarea
                ref={textareaRef}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  resizeTextarea();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send(draft);
                  }
                }}
                placeholder="Message"
                aria-label="Message"
                rows={1}
                maxLength={1000}
                className="flex-1 resize-none rounded-3xl border border-border bg-slate-50 px-4 py-2.5 text-[15px] text-text max-h-28 leading-snug"
              />
              <button
                type="button"
                onClick={() => send(draft)}
                disabled={!draft.trim() || !thread}
                aria-label="Send"
                className={`h-11 w-11 shrink-0 rounded-full text-white flex items-center justify-center disabled:opacity-40 ${bubbleMine}`}
              >
                <Send size={19} />
              </button>
            </div>
          </footer>
        </>
      )}
    </div>
  );
}
