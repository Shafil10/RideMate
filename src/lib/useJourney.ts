import { useEffect, useState } from "react";
import { fetchJourneyGuide, fetchJourneyRoute, type JourneyGuide, type JourneyRoute } from "./api";

export interface JourneyEnd {
  lat: number;
  lng: number;
  label?: string;
}

interface JourneyState {
  route: JourneyRoute | null;
  guide: JourneyGuide | null;
  loadingRoute: boolean;
  loadingGuide: boolean;
  error: string | null;
}

const EMPTY: JourneyState = { route: null, guide: null, loadingRoute: false, loadingGuide: false, error: null };

// Loads a trip's journey in two stages: the road route first (about a second, so
// the map can draw the real route right away), then the AI guide with verified
// landmarks (several seconds — it checks each landmark against OpenStreetMap).
// Any response for a trip that's no longer selected is dropped.
export function useJourney(
  origin: JourneyEnd | null,
  destination: JourneyEnd | null,
  departureTime: string | undefined,
  token: string | null,
  enabled = true,
): JourneyState {
  const [state, setState] = useState<JourneyState>(EMPTY);

  const key =
    enabled && token && origin && destination
      ? `${origin.lat.toFixed(5)},${origin.lng.toFixed(5)}>${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}@${departureTime ?? ""}`
      : null;

  useEffect(() => {
    if (!key || !origin || !destination || !token) {
      setState(EMPTY);
      return;
    }
    let active = true;
    const body = {
      origin: { lat: origin.lat, lng: origin.lng, label: origin.label },
      destination: { lat: destination.lat, lng: destination.lng, label: destination.label },
      departureTime: departureTime ? new Date(departureTime).toISOString() : undefined,
    };
    setState({ ...EMPTY, loadingRoute: true, loadingGuide: true });

    // Short debounce: typing a time or swapping ends fires several changes in a row.
    const timer = setTimeout(() => {
      fetchJourneyRoute(body, token)
        .then(({ route }) => active && setState((s) => ({ ...s, route: s.guide?.route ?? route, loadingRoute: false })))
        .catch(() => active && setState((s) => ({ ...s, loadingRoute: false })));
      fetchJourneyGuide(body, token)
        .then(({ guide }) => active && setState((s) => ({ ...s, guide, route: guide.route, loadingRoute: false, loadingGuide: false })))
        .catch((err) =>
          active &&
          setState((s) => ({ ...s, loadingGuide: false, error: err instanceof Error ? err.message : "Couldn't build the journey." })),
        );
    }, 250);

    return () => {
      active = false;
      clearTimeout(timer);
    };
    // The key captures every input that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return state;
}
