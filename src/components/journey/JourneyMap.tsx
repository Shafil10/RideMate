import { useEffect, useMemo, useState } from "react";
import { MapContainer, TileLayer, Marker, Polyline, Tooltip, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { JourneyLandmark } from "../../lib/api";
import { DHAKA_CENTER, TILE_ATTRIBUTION, TILE_URL } from "../../lib/mapTiles";

export interface MapPoint {
  lat: number;
  lng: number;
}

interface JourneyMapProps {
  origin: MapPoint | null;
  destination: MapPoint | null;
  // Real road geometry, [lat, lng] pairs. Without it, a dashed straight line is drawn.
  route?: [number, number][] | null;
  landmarks?: JourneyLandmark[];
  selectedLandmarkId?: string | null;
  onSelectLandmark?: (id: string) => void;
  // Extra space (px) to keep clear when framing the route — e.g. the height of a
  // bottom sheet sitting over the lower part of the map.
  padBottom?: number;
  padTop?: number;
  interactive?: boolean;
  showAttribution?: boolean;
  // When there's no route yet, centre on this (the rider's own location).
  focus?: MapPoint | null;
}

const originIcon = L.divIcon({
  className: "",
  iconSize: [22, 22],
  iconAnchor: [11, 11],
  html: `<div class="rm-pin-origin"><span></span></div>`,
});

const destIcon = L.divIcon({
  className: "",
  iconSize: [22, 22],
  iconAnchor: [11, 11],
  html: `<div class="rm-pin-dest"><span></span></div>`,
});

const youIcon = L.divIcon({
  className: "",
  iconSize: [22, 22],
  iconAnchor: [11, 11],
  html: `<div class="rm-pin-you"></div>`,
});

function landmarkIcon(n: number, selected: boolean) {
  const size = selected ? 32 : 26;
  return L.divIcon({
    className: "",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div class="rm-pin-landmark${selected ? " is-selected" : ""}">${n}</div>`,
  });
}

function Framer({
  points,
  padTop,
  padBottom,
  focusPoint,
}: {
  points: [number, number][];
  padTop: number;
  padBottom: number;
  focusPoint: [number, number] | null;
}) {
  const map = useMap();
  const key = points.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join("|") + `/${padTop}/${padBottom}`;
  useEffect(() => {
    // animate:false — an animated zoom leaves a timer that can fire after the map
    // unmounts, throwing "_leaflet_pos" errors (see RouteMapPreview).
    if (points.length >= 2) {
      map.fitBounds(L.latLngBounds(points), {
        paddingTopLeft: [40, padTop + 40],
        paddingBottomRight: [40, padBottom + 40],
        maxZoom: 16,
        animate: false,
      });
    } else if (points.length === 1) {
      map.setView(points[0], 15, { animate: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (focusPoint) map.panTo(focusPoint, { animate: true, duration: 0.5 });
  }, [map, focusPoint]);
  return null;
}

// Decides which landmark names fit on the map at the current zoom: a label that
// would overlap one already placed is hidden (its numbered pin stays, and the
// guide's list shows the name). The selected landmark always gets its label.
function LabelLayout({
  landmarks,
  selectedId,
  onChange,
}: {
  landmarks: JourneyLandmark[];
  selectedId: string | null | undefined;
  onChange: (ids: Set<string>) => void;
}) {
  const map = useMap();
  useEffect(() => {
    function layout() {
      const order = [...landmarks].sort((a, b) => (a.id === selectedId ? -1 : b.id === selectedId ? 1 : 0));
      const placed: { x1: number; x2: number; y1: number; y2: number }[] = [];
      const shown = new Set<string>();
      for (const lm of order) {
        const p = map.latLngToContainerPoint([lm.lat, lm.lng]);
        const w = Math.min(160, lm.name.length * 6.6 + 16);
        const rect = { x1: p.x - w / 2, x2: p.x + w / 2, y1: p.y - 40, y2: p.y - 14 };
        const overlaps = placed.some((r) => rect.x1 < r.x2 && rect.x2 > r.x1 && rect.y1 < r.y2 && rect.y2 > r.y1);
        if (!overlaps || lm.id === selectedId) {
          placed.push(rect);
          shown.add(lm.id);
        }
      }
      onChange(shown);
    }
    layout();
    map.on("zoomend moveend resize", layout);
    return () => {
      map.off("zoomend moveend resize", layout);
    };
  }, [map, landmarks, selectedId, onChange]);
  return null;
}

// The route as a passenger should understand it: the real roads, numbered
// landmarks with their names on the map, and clear start/end markers.
export default function JourneyMap({
  origin,
  destination,
  route,
  landmarks = [],
  selectedLandmarkId,
  onSelectLandmark,
  padBottom = 0,
  padTop = 0,
  interactive = true,
  showAttribution = false,
  focus,
}: JourneyMapProps) {
  const line: [number, number][] | null = useMemo(() => {
    if (route && route.length >= 2) return route;
    if (origin && destination) return [[origin.lat, origin.lng], [destination.lat, destination.lng]];
    return null;
  }, [route, origin, destination]);
  const isRoadRoute = !!route && route.length > 2;

  const framePoints: [number, number][] = useMemo(() => {
    if (line) return line;
    const p = origin ?? destination ?? focus;
    return p ? [[p.lat, p.lng]] : [];
  }, [line, origin, destination, focus]);

  const selected = landmarks.find((l) => l.id === selectedLandmarkId) ?? null;
  const focusPoint: [number, number] | null = useMemo(() => (selected ? [selected.lat, selected.lng] : null), [selected]);
  const onlyYou = !destination && !!(origin ?? focus);
  const [labelled, setLabelled] = useState<Set<string>>(() => new Set());

  return (
    <MapContainer
      center={framePoints[0] ?? DHAKA_CENTER}
      zoom={13}
      // Quarter-step zoom lets fitBounds frame the route tightly instead of
      // snapping a whole level further out.
      zoomSnap={0.25}
      style={{ height: "100%", width: "100%" }}
      zoomControl={false}
      attributionControl={showAttribution}
      dragging={interactive}
      touchZoom={interactive}
      scrollWheelZoom={interactive}
      doubleClickZoom={interactive}
    >
      <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} />

      {line && (
        <>
          <Polyline positions={line} pathOptions={{ color: "#ffffff", weight: 10, opacity: 0.95, lineCap: "round", lineJoin: "round" }} />
          <Polyline
            positions={line}
            pathOptions={{
              color: "#111827",
              weight: 5,
              opacity: 1,
              lineCap: "round",
              lineJoin: "round",
              dashArray: isRoadRoute ? undefined : "2 10",
            }}
          />
        </>
      )}

      {landmarks.map((lm, i) => (
        <Marker
          key={lm.id}
          position={[lm.lat, lm.lng]}
          icon={landmarkIcon(i + 1, lm.id === selectedLandmarkId)}
          zIndexOffset={lm.id === selectedLandmarkId ? 800 : 400}
          eventHandlers={onSelectLandmark ? { click: () => onSelectLandmark(lm.id) } : undefined}
        >
          {labelled.has(lm.id) && (
            <Tooltip permanent direction="top" offset={[0, -14]} className="rm-landmark-label">
              {lm.name}
            </Tooltip>
          )}
        </Marker>
      ))}

      {origin && <Marker position={[origin.lat, origin.lng]} icon={onlyYou ? youIcon : originIcon} zIndexOffset={900} />}
      {!origin && focus && <Marker position={[focus.lat, focus.lng]} icon={youIcon} />}
      {destination && <Marker position={[destination.lat, destination.lng]} icon={destIcon} zIndexOffset={900} />}

      {landmarks.length > 0 && <LabelLayout landmarks={landmarks} selectedId={selectedLandmarkId} onChange={setLabelled} />}
      <Framer points={framePoints} padTop={padTop} padBottom={padBottom} focusPoint={focusPoint} />
    </MapContainer>
  );
}
