import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { registerPushToken, unregisterPushToken } from "../../lib/api";
import { CHECK_CALLS_EVENT } from "../../lib/events";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../ui";

// Renders nothing. Owns the phone's push-notification lifecycle: asks permission,
// registers this install's token with the server, drops it on logout, and routes
// a tapped notification to the right screen.
//
// Native only — and it degrades quietly: if the Android build has no
// google-services.json (Firebase not set up yet), register() fails, we log it, and
// the rest of the app carries on without push.

type PushData = Record<string, string | undefined>;

// Types of push worth a toast if one lands while the app is open. Messages and
// calls are excluded: they already surface in the UI through polling.
const TOAST_TYPES = new Set(["offer", "booking", "trip", "ride-cancelled", "rate"]);

export default function PushBootstrap() {
  const { user, token } = useAuth();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const tokenRef = useRef(token);
  tokenRef.current = token;
  const roleRef = useRef(user?.defaultRole);
  roleRef.current = user?.defaultRole;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const toastRef = useRef(showToast);
  toastRef.current = showToast;

  const deviceTokenRef = useRef<string | null>(null);
  const lastAuthTokenRef = useRef<string | null>(null);

  // Listeners: attached once for the life of the app.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let cancelled = false;
    const handles: PluginListenerHandle[] = [];

    function route(data: PushData) {
      switch (data.type) {
        case "message":
          if (data.rideId && data.userId) navigateRef.current(`/messages/${data.rideId}/${data.userId}`);
          break;
        case "call":
          // The ring itself comes from the normal incoming-call poll; this just
          // makes it happen now.
          window.dispatchEvent(new Event(CHECK_CALLS_EVENT));
          break;
        case "trip":
          if (data.rideId) navigateRef.current(`/trip/${data.rideId}`);
          break;
        case "rate":
          navigateRef.current("/activity");
          break;
        case "offer":
        case "booking":
          navigateRef.current(roleRef.current === "driver" ? "/driver/rides" : "/passenger");
          break;
        case "ride-cancelled":
          navigateRef.current("/passenger");
          break;
      }
    }

    (async () => {
      const track = async (pending: Promise<PluginListenerHandle>) => {
        const handle = await pending;
        if (cancelled) handle.remove();
        else handles.push(handle);
      };
      await track(
        PushNotifications.addListener("registration", ({ value }) => {
          deviceTokenRef.current = value;
          if (tokenRef.current) registerPushToken(value, tokenRef.current).catch(() => {});
        }),
      );
      await track(
        PushNotifications.addListener("registrationError", (err) => {
          console.warn("[push] registration failed — is google-services.json in android/app?", err);
        }),
      );
      await track(
        PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
          route((action.notification.data ?? {}) as PushData);
        }),
      );
      await track(
        PushNotifications.addListener("pushNotificationReceived", (notification) => {
          const type = (notification.data as PushData | undefined)?.type;
          if (type && TOAST_TYPES.has(type) && notification.title) {
            toastRef.current(notification.body ? `${notification.title}: ${notification.body}` : notification.title);
          }
        }),
      );
    })();

    return () => {
      cancelled = true;
      handles.forEach((h) => h.remove());
    };
  }, []);

  // Ask for permission and register whenever someone is signed in.
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !user?.id) return;
    let cancelled = false;

    (async () => {
      try {
        let permission = await PushNotifications.checkPermissions();
        if (permission.receive === "prompt" || permission.receive === "prompt-with-rationale") {
          permission = await PushNotifications.requestPermissions();
        }
        if (cancelled || permission.receive !== "granted") return;

        // Android 8+ needs channels. "calls" is the loud one: max importance so an
        // incoming-call notification pops up and rings like a call, not a quiet ping.
        await PushNotifications.createChannel({
          id: "calls",
          name: "Calls",
          description: "Incoming RideMate calls",
          importance: 5,
          visibility: 1,
          vibration: true,
          lights: true,
        });
        await PushNotifications.createChannel({
          id: "default",
          name: "Ride updates",
          description: "Messages, fare offers and trip updates",
          importance: 4,
          visibility: 1,
          vibration: true,
        });
        await PushNotifications.register();
      } catch (err) {
        console.warn("[push] couldn't enable notifications:", err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  // Signing out: stop this phone receiving that account's notifications.
  useEffect(() => {
    if (token) {
      lastAuthTokenRef.current = token;
      return;
    }
    if (deviceTokenRef.current && lastAuthTokenRef.current) {
      unregisterPushToken(deviceTokenRef.current, lastAuthTokenRef.current).catch(() => {});
    }
    lastAuthTokenRef.current = null;
  }, [token]);

  return null;
}
