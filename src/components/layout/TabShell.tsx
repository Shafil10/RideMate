import { Outlet, useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Home, ListChecks, Clock, UserRound, Car, MessageCircle } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useUnreadMessages } from "../../lib/useUnreadMessages";
import TabBar, { type TabDef } from "../ui/TabBar";
import ChatboxWidget from "../chatbot/ChatboxWidget";

export default function TabShell() {
  const { user, token } = useAuth();
  const location = useLocation();
  const unread = useUnreadMessages(token);
  const isDriverMode = user?.defaultRole === "driver";

  const messagesTab: TabDef = {
    to: "/messages",
    label: "Messages",
    icon: <MessageCircle size={20} />,
    badge: unread,
  };

  const passengerTabs: TabDef[] = [
    { to: "/passenger", label: "Home", icon: <Home size={20} /> },
    { to: "/passenger/requests", label: "Requests", icon: <ListChecks size={20} /> },
    { to: "/activity", label: "Activity", icon: <Clock size={20} /> },
    messagesTab,
    { to: "/profile", label: "Profile", icon: <UserRound size={20} /> },
  ];

  const driverTabs: TabDef[] = [
    { to: "/driver", label: "Home", icon: <Home size={20} /> },
    { to: "/driver/rides", label: "My Rides", icon: <Car size={20} /> },
    { to: "/activity", label: "Activity", icon: <Clock size={20} /> },
    messagesTab,
    { to: "/profile", label: "Profile", icon: <UserRound size={20} /> },
  ];

  return (
    <div className="min-h-screen bg-background">
      <AnimatePresence mode="wait">
        <motion.main
          key={location.pathname}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.2 }}
        >
          <Outlet />
        </motion.main>
      </AnimatePresence>
      <TabBar tabs={isDriverMode ? driverTabs : passengerTabs} accent={isDriverMode ? "driver" : "primary"} />
      {/* Home screens are a full-screen map with a bottom sheet — the bubble moves up
          beside the map so it doesn't sit on the sheet's main button. */}
      <ChatboxWidget placement={location.pathname === "/passenger" || location.pathname === "/driver" ? "top" : "bottom"} />
    </div>
  );
}
