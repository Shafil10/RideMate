import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useJourney, type JourneyEnd } from "../../lib/useJourney";
import JourneyMap from "./JourneyMap";
import JourneyGuidePanel from "./JourneyGuidePanel";

interface RideJourneySheetProps {
  open: boolean;
  onClose: () => void;
  from: JourneyEnd | null;
  to: JourneyEnd | null;
  departureTime: string;
  title?: string;
}

// Full-screen "your journey" view for a booked ride: the real road route from the
// rider's pickup to their drop-off, AI-picked landmarks on the map, and the guide.
export default function RideJourneySheet({ open, onClose, from, to, departureTime, title = "Your journey" }: RideJourneySheetProps) {
  const { token } = useAuth();
  const journey = useJourney(from, to, departureTime, token, open);
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ y: "100%" }}
          animate={{ y: 0 }}
          exit={{ y: "100%" }}
          transition={{ type: "spring", damping: 32, stiffness: 320 }}
          className="fixed inset-0 z-[70] bg-background flex flex-col"
          role="dialog"
          aria-label={title}
        >
          <div className="relative h-[46dvh] shrink-0">
            <JourneyMap
              origin={from}
              destination={to}
              route={journey.route?.coordinates}
              landmarks={journey.guide?.landmarks}
              selectedLandmarkId={selected}
              onSelectLandmark={setSelected}
              padTop={56}
              showAttribution
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close journey"
              className="absolute left-4 top-[max(env(safe-area-inset-top),14px)] z-[1000] h-11 w-11 rounded-full bg-white shadow-lg flex items-center justify-center text-text"
            >
              <ArrowLeft size={22} />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto -mt-5 relative z-[1000] rounded-t-[28px] bg-background px-4 pt-5 pb-[max(env(safe-area-inset-bottom),20px)]">
            <div className="mx-auto max-w-lg flex flex-col gap-3">
              <h2 className="text-lg font-bold text-text px-1">{title}</h2>
              {!from || !to ? (
                <p className="text-sm text-text-muted px-1">This ride doesn't have pinned locations, so we can't map the journey.</p>
              ) : (
                <JourneyGuidePanel
                  route={journey.route}
                  guide={journey.guide}
                  loadingGuide={journey.loadingGuide}
                  originLabel={from.label ?? "Pickup"}
                  destinationLabel={to.label ?? "Drop-off"}
                  selectedLandmarkId={selected}
                  onSelectLandmark={setSelected}
                />
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
