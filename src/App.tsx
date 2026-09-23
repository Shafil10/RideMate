import { useEffect, useState, Suspense, lazy } from "react";
import { Routes, Route } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { CallProvider } from "./context/CallContext";
import { ToastProvider } from "./components/ui";
import { setAppStatusBar } from "./lib/statusBar";
import TabShell from "./components/layout/TabShell";
import RequireAuth from "./components/layout/RequireAuth";
import RideRedirect from "./components/layout/RideRedirect";
import PushBootstrap from "./components/layout/PushBootstrap";
import SplashScreen from "./components/layout/SplashScreen";
import LoginPage from "./pages/LoginPage";

// Lazy-loaded: none of these are needed for the initial paint (auth screen),
// only after login/navigation — keeps the entry bundle small.
const LandingPage = lazy(() => import("./pages/LandingPage"));
const PassengerHome = lazy(() => import("./pages/passenger/PassengerHome"));
const MyRequests = lazy(() => import("./pages/passenger/MyRequests"));
const DriverHome = lazy(() => import("./pages/driver/DriverHome"));
const MyOfferedRides = lazy(() => import("./pages/driver/MyOfferedRides"));
const ActivityPage = lazy(() => import("./pages/ActivityPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const MessagesPage = lazy(() => import("./pages/messages/MessagesPage"));
const ChatPage = lazy(() => import("./pages/messages/ChatPage"));
const TrackRidePage = lazy(() => import("./pages/trips/TrackRidePage"));
const DriverTripPage = lazy(() => import("./pages/trips/DriverTripPage"));

function RouteFallback() {
  return <div className="min-h-screen bg-background" />;
}

function AppRoutes() {
  const { hydrated } = useAuth();
  const [splashDone, setSplashDone] = useState(false);
  const showSplash = !splashDone || !hydrated;

  useEffect(() => {
    if (!showSplash) setAppStatusBar();
  }, [showSplash]);

  return (
    <>
      <AnimatePresence>{showSplash && <SplashScreen onDone={() => setSplashDone(true)} />}</AnimatePresence>

      {!showSplash && (
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<LoginPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/about" element={<LandingPage />} />
            <Route path="/rides" element={<RideRedirect />} />

            {/* Full-screen thread — deliberately outside TabShell so the tab bar
                and helpline bubble don't sit on top of the composer. */}
            <Route path="/messages/:rideId/:userId" element={<RequireAuth><ChatPage /></RequireAuth>} />

            {/* Full-screen live-trip maps, for the same reason. */}
            <Route path="/trip/:rideId" element={<RequireAuth><TrackRidePage /></RequireAuth>} />
            <Route path="/driver/trip/:rideId" element={<RequireAuth><DriverTripPage /></RequireAuth>} />

            <Route element={<RequireAuth><TabShell /></RequireAuth>}>
              <Route path="/passenger" element={<PassengerHome />} />
              <Route path="/passenger/requests" element={<MyRequests />} />
              <Route path="/driver" element={<DriverHome />} />
              <Route path="/driver/rides" element={<MyOfferedRides />} />
              <Route path="/activity" element={<ActivityPage />} />
              <Route path="/messages" element={<MessagesPage />} />
              <Route path="/profile" element={<ProfilePage />} />
            </Route>
          </Routes>
        </Suspense>
      )}
    </>
  );
}

function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <CallProvider>
          <PushBootstrap />
          <AppRoutes />
        </CallProvider>
      </ToastProvider>
    </AuthProvider>
  );
}

export default App;
