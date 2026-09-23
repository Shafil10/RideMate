import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  answerCallRequest,
  endCallRequest,
  fetchCall,
  fetchIceServers,
  fetchIncomingCall,
  startCallRequest,
  type CallStatus,
  type IncomingCall,
} from "../lib/api";
import { startRingtone, stopRingtone } from "../lib/ringtone";
import { CHECK_CALLS_EVENT } from "../lib/events";
import { useAuth } from "./AuthContext";
import { useToast } from "../components/ui";
import CallScreen from "../components/calls/CallScreen";
import CallOptionsSheet from "../components/calls/CallOptionsSheet";

// Free in-app voice calls over WebRTC. The server (routes/calls.ts) is only the
// signalling channel — it relays one SDP offer and one SDP answer, polled like the
// rest of the app's realtime bits. Audio then flows phone-to-phone.
//
// How a call reaches the callee: while RideMate is open it's picked up by the
// incoming-call poll below; while it's closed, the server also sends a push
// notification (when Firebase is configured), and tapping it opens the app straight
// into the same poll. Without push, a call only rings while the app is open.
//
// With STUN only (no TURN relay configured on the server) a minority of mobile
// networks can't connect directly — the UI points those users at the regular call.

export interface CallPeer {
  rideId: string;
  userId: string;
  name: string;
  phone: string | null;
}

export type CallPhase = "idle" | "calling" | "incoming" | "connecting" | "active" | "ended";

export interface CallState {
  phase: CallPhase;
  peerName: string;
  muted: boolean;
  seconds: number;
  // Why a call ended ("Call declined", "No answer"…), shown briefly on the call screen.
  message: string | null;
}

interface CallContextValue {
  phase: CallPhase;
  startCall: (peer: CallPeer) => void;
  // The "Free call / Regular call" chooser — the single entry point every
  // Call button in the app opens.
  openCallOptions: (peer: CallPeer) => void;
}

const CallContext = createContext<CallContextValue | null>(null);

const IDLE_POLL_MS = 3000;
const CALL_POLL_MS = 1500;
const RING_TIMEOUT_MS = 45_000;
const ICE_GATHER_TIMEOUT_MS = 3500;
const ENDED_BANNER_MS = 2200;
const FALLBACK_ICE: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];

const idleState: CallState = { phase: "idle", peerName: "", muted: false, seconds: 0, message: null };

const TERMINAL: CallStatus[] = ["declined", "cancelled", "missed", "ended"];

function micErrorMessage(err: unknown): string {
  if (err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError")) {
    return "Microphone access is blocked. Allow it in your phone's settings to make free calls.";
  }
  if (err instanceof DOMException && err.name === "NotFoundError") {
    return "No microphone found on this device.";
  }
  return err instanceof Error ? err.message : "Couldn't start the call.";
}

// Non-trickle signalling: wait until the browser has gathered its network
// candidates so the SDP we send already contains them. Capped, because a device
// on a restrictive network can sit in "gathering" for a long time — whatever was
// found by then is enough to try.
function waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener("icegatheringstatechange", check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === "complete") done();
    };
    const timer = setTimeout(done, ICE_GATHER_TIMEOUT_MS);
    pc.addEventListener("icegatheringstatechange", check);
  });
}

export function CallProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  const { showToast } = useToast();

  const [state, setState] = useState<CallState>(idleState);
  const [optionsPeer, setOptionsPeer] = useState<CallPeer | null>(null);

  const audioRef = useRef<HTMLAudioElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const callIdRef = useRef<string | null>(null);
  const incomingRef = useRef<IncomingCall | null>(null);
  const iceRef = useRef<RTCIceServer[] | null>(null);
  const remoteAppliedRef = useRef(false);
  const ringingSinceRef = useRef<number | null>(null);
  const connectedAtRef = useRef<number | null>(null);
  // Bumped every time a call starts or ends; each async step compares against the
  // value it started with so a hang-up mid-setup can't leave a zombie connection.
  const sessionRef = useRef(0);

  // Mirrors of state/props for the polling callbacks, which outlive a render.
  const phaseRef = useRef<CallPhase>("idle");
  const tokenRef = useRef(token);
  tokenRef.current = token;

  const setPhase = useCallback((phase: CallPhase, patch: Partial<CallState> = {}) => {
    phaseRef.current = phase;
    setState((s) => ({ ...s, phase, ...patch }));
  }, []);

  const teardown = useCallback(() => {
    stopRingtone();
    sessionRef.current += 1;
    pcRef.current?.close();
    pcRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (audioRef.current) audioRef.current.srcObject = null;
    callIdRef.current = null;
    incomingRef.current = null;
    remoteAppliedRef.current = false;
    ringingSinceRef.current = null;
    connectedAtRef.current = null;
  }, []);

  // Ends whatever is in progress. `message` (if any) is shown on the call screen
  // for a moment before it dismisses; `notifyServer` tells the other side.
  const finish = useCallback(
    (message: string | null, notifyServer: boolean) => {
      const id = callIdRef.current;
      const authToken = tokenRef.current;
      teardown();
      if (notifyServer && id && authToken) endCallRequest(id, authToken).catch(() => {});

      if (!message) {
        phaseRef.current = "idle";
        setState(idleState);
        return;
      }
      setPhase("ended", { message, muted: false });
      setTimeout(() => {
        if (phaseRef.current === "ended") {
          phaseRef.current = "idle";
          setState(idleState);
        }
      }, ENDED_BANNER_MS);
    },
    [teardown, setPhase],
  );

  const getMicrophone = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Free calls aren't supported on this device — use a regular call.");
    }
    return navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  }, []);

  const createPeer = useCallback(
    async (stream: MediaStream) => {
      if (!iceRef.current) {
        try {
          iceRef.current = (await fetchIceServers(tokenRef.current!)).iceServers;
        } catch {
          iceRef.current = FALLBACK_ICE;
        }
      }
      const pc = new RTCPeerConnection({ iceServers: iceRef.current });
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));

      pc.ontrack = (e) => {
        const audio = audioRef.current;
        if (!audio) return;
        audio.srcObject = e.streams[0] ?? new MediaStream([e.track]);
        audio.play().catch(() => {});
      };
      pc.onconnectionstatechange = () => {
        if (pcRef.current !== pc) return;
        if (pc.connectionState === "connected") {
          if (phaseRef.current === "connecting" || phaseRef.current === "calling") {
            stopRingtone();
            connectedAtRef.current = Date.now();
            setPhase("active", { seconds: 0 });
          }
        } else if (pc.connectionState === "failed") {
          finish("Couldn't connect — try a regular call instead.", true);
        }
      };

      pcRef.current = pc;
      return pc;
    },
    [finish, setPhase],
  );

  const startCall = useCallback(
    async (peer: CallPeer) => {
      const authToken = tokenRef.current;
      if (!authToken || phaseRef.current !== "idle") return;

      setOptionsPeer(null);
      setPhase("calling", { peerName: peer.name, muted: false, seconds: 0, message: null });
      const session = ++sessionRef.current;
      const stale = () => sessionRef.current !== session;

      try {
        const stream = await getMicrophone();
        if (stale()) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const pc = await createPeer(stream);
        if (stale()) return;
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await waitForIceGathering(pc);
        if (stale()) return;

        const { call } = await startCallRequest(peer.rideId, peer.userId, JSON.stringify(pc.localDescription), authToken);
        if (stale()) {
          endCallRequest(call.id, authToken).catch(() => {});
          return;
        }
        callIdRef.current = call.id;
        ringingSinceRef.current = Date.now();
        startRingtone("outgoing");
      } catch (err) {
        if (stale()) return;
        finish(micErrorMessage(err), false);
      }
    },
    [createPeer, finish, getMicrophone, setPhase],
  );

  const acceptIncoming = useCallback(async () => {
    const incoming = incomingRef.current;
    const authToken = tokenRef.current;
    if (!incoming || !authToken || phaseRef.current !== "incoming") return;

    stopRingtone();
    setPhase("connecting");
    const session = ++sessionRef.current;
    const stale = () => sessionRef.current !== session;

    try {
      const stream = await getMicrophone();
      if (stale()) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      const pc = await createPeer(stream);
      if (stale()) return;
      await pc.setRemoteDescription(JSON.parse(incoming.offer));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIceGathering(pc);
      if (stale()) return;

      await answerCallRequest(incoming.id, JSON.stringify(pc.localDescription), authToken);
    } catch (err) {
      if (stale()) return;
      finish(micErrorMessage(err), true);
    }
  }, [createPeer, finish, getMicrophone, setPhase]);

  const hangUp = useCallback(() => finish(null, true), [finish]);

  const toggleMute = useCallback(() => {
    const tracks = streamRef.current?.getAudioTracks() ?? [];
    const nextMuted = tracks.some((t) => t.enabled);
    tracks.forEach((t) => (t.enabled = !nextMuted));
    setState((s) => ({ ...s, muted: nextMuted }));
  }, []);

  const receiveIncoming = useCallback(
    (call: IncomingCall) => {
      incomingRef.current = call;
      callIdRef.current = call.id;
      setPhase("incoming", { peerName: call.callerName, muted: false, seconds: 0, message: null });
      startRingtone("incoming");
    },
    [setPhase],
  );

  // What the server says about the current call decides what happens next: the
  // caller learns of an answer/decline, and either side learns the other hung up.
  const applyRemoteStatus = useCallback(
    (status: CallStatus, answer: string | null) => {
      const phase = phaseRef.current;

      if (phase === "calling") {
        if (status === "active" && answer && !remoteAppliedRef.current && pcRef.current) {
          remoteAppliedRef.current = true;
          const pc = pcRef.current;
          stopRingtone();
          setPhase("connecting");
          pc.setRemoteDescription(JSON.parse(answer)).catch(() => {
            if (pcRef.current === pc) finish("Couldn't connect the call.", true);
          });
        } else if (status === "declined") finish("Call declined", false);
        else if (status === "missed") finish("No answer", false);
        else if (TERMINAL.includes(status)) finish("Call ended", false);
        else if (ringingSinceRef.current && Date.now() - ringingSinceRef.current > RING_TIMEOUT_MS) {
          finish("No answer", true);
        }
        return;
      }

      if (phase === "incoming") {
        if (status !== "ringing") finish("Missed call", false);
        return;
      }

      if ((phase === "connecting" || phase === "active") && TERMINAL.includes(status)) {
        finish("Call ended", false);
      }
    },
    [finish, setPhase],
  );

  // Idle: listen for an incoming call. In a call: watch its status.
  useEffect(() => {
    if (!token) return;
    let stopped = false;

    if (state.phase === "idle") {
      const tick = async () => {
        if (document.hidden) return;
        try {
          const { call } = await fetchIncomingCall(token);
          if (!stopped && call && phaseRef.current === "idle") receiveIncoming(call);
        } catch {
          // transient network error — try again next tick
        }
      };
      tick();
      const interval = setInterval(tick, IDLE_POLL_MS);
      // Check immediately when the app comes back to the foreground (a call may have
      // rung while it was backgrounded) or when a call notification is tapped,
      // rather than waiting out the next 3-second tick.
      document.addEventListener("visibilitychange", tick);
      window.addEventListener(CHECK_CALLS_EVENT, tick);
      return () => {
        stopped = true;
        clearInterval(interval);
        document.removeEventListener("visibilitychange", tick);
        window.removeEventListener(CHECK_CALLS_EVENT, tick);
      };
    }

    if (state.phase === "ended") return;

    const tick = async () => {
      const id = callIdRef.current;
      if (!id) return;
      try {
        const { call } = await fetchCall(id, token);
        if (!stopped && callIdRef.current === id) applyRemoteStatus(call.status, call.answer);
      } catch {
        // transient network error — try again next tick
      }
    };
    const interval = setInterval(tick, CALL_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [token, state.phase, receiveIncoming, applyRemoteStatus]);

  // Call timer.
  useEffect(() => {
    if (state.phase !== "active") return;
    const interval = setInterval(() => {
      if (connectedAtRef.current) {
        setState((s) => ({ ...s, seconds: Math.floor((Date.now() - connectedAtRef.current!) / 1000) }));
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [state.phase]);

  // Logging out (or the session expiring) drops any call.
  useEffect(() => {
    if (!token && phaseRef.current !== "idle") finish(null, false);
  }, [token, finish]);

  // Closing the tab / app mid-call shouldn't leave the other side ringing or hanging.
  useEffect(() => {
    const onUnload = () => {
      const id = callIdRef.current;
      const authToken = tokenRef.current;
      if (id && authToken && phaseRef.current !== "idle") endCallRequest(id, authToken).catch(() => {});
    };
    window.addEventListener("pagehide", onUnload);
    return () => window.removeEventListener("pagehide", onUnload);
  }, []);

  const startCallWithToast = useCallback(
    (peer: CallPeer) => {
      if (phaseRef.current !== "idle") {
        showToast("You're already on a call.", "error");
        return;
      }
      void startCall(peer);
    },
    [startCall, showToast],
  );

  const value = useMemo<CallContextValue>(
    () => ({ phase: state.phase, startCall: startCallWithToast, openCallOptions: setOptionsPeer }),
    [state.phase, startCallWithToast],
  );

  return (
    <CallContext.Provider value={value}>
      {children}
      {/* Remote audio sink — must be in the DOM for the whole call. */}
      <audio ref={audioRef} autoPlay playsInline />
      <CallOptionsSheet peer={optionsPeer} onClose={() => setOptionsPeer(null)} onFreeCall={startCallWithToast} />
      <CallScreen state={state} onAccept={acceptIncoming} onDecline={hangUp} onHangUp={hangUp} onToggleMute={toggleMute} />
    </CallContext.Provider>
  );
}

export function useCall() {
  const ctx = useContext(CallContext);
  if (!ctx) throw new Error("useCall must be used within CallProvider");
  return ctx;
}
