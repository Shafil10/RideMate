import { useEffect, useRef } from "react";
import { MapContainer, TileLayer, Marker, Polyline, Tooltip, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { LatLng } from "../rides/PickupMapPicker";
import type { JourneyLandmark } from "../../lib/api";
import { TILE_ATTRIBUTION, TILE_URL } from "../../lib/mapTiles";

export interface MapStop {
  lat: number;
  lng: number;
  label: string;
}

interface TripMapProps {
  driver: (LatLng & { heading?: number | null }) | null;
  stops: MapStop[];
  origin: LatLng | null;
  destination: LatLng | null;
  // "fit" keeps the car and every stop in view (a rider watching the car arrive);
  // "follow" stays centred on the car (the driver). Either stops once the user
  // drags the map themselves, so it never fights them.
  framing?: "fit" | "follow";
  driverLabel?: string;
  // Real road route and AI landmarks from the journey guide, when available.
  routeLine?: [number, number][] | null;
  landmarks?: JourneyLandmark[];
}

const DHAKA_CENTER: [number, number] = [23.8103, 90.4125];

// A rotating "navigation arrow" for the car — points the way it's heading.
function carIcon(heading: number | null | undefined) {
  const rotation = typeof heading === "number" ? heading : 0;
  return L.divIcon({
    className: "",
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    html: `<div style="width:44px;height:44px;transform:rotate(${rotation}deg);transition:transform .6s linear;filter:drop-shadow(0 3px 6px rgba(0,0,0,.35));">
      <svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">
        <circle cx="22" cy="22" r="20" fill="#16a34a" stroke="#fff" stroke-width="3"/>
        <path d="M22 10 L31 31 L22 26.5 L13 31 Z" fill="#fff"/>
      </svg></div>`,
  });
}

function stopIcon(label: string) {
  return L.divIcon({
    className: "",
    iconSize: [30, 30],
    iconAnchor: [15, 30],
    html: `<div style="width:30px;height:30px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#2563eb;border:2.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;">
      <span style="transform:rotate(45deg);color:#fff;font:700 12px Inter,sans-serif;">${label}</span></div>`,
  });
}

const destIcon = L.divIcon({
  className: "",
  iconSize: [22, 22],
  iconAnchor: [11, 22],
  html: `<div style="width:22px;height:22px;border-radius:50% 50% 50% 0;background:#dc2626;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35);transform:rotate(-45deg);"></div>`,
});

function landmarkIcon(n: number) {
  return L.divIcon({
    className: "",
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    html: `<div class="rm-pin-landmark">${n}</div>`,
  });
}

function Camera({ points, framing, driver }: { points: [number, number][]; framing: "fit" | "follow"; driver: TripMapProps["driver"] }) {
  const map = useMap();
  const userMovedRef = useRef(false);
  const initialFitDoneRef = useRef(false);

  useEffect(() => {
    const stop = () => {
      userMovedRef.current = true;
    };
    map.on("dragstart", stop);
    return () => {
      map.off("dragstart", stop);
    };
  }, [map]);

  const pointsKey = points.map((p) => p.join(",")).join("|");

  useEffect(() => {
    if (points.length === 0) return;
    const first = !initialFitDoneRef.current;
    if (!first && userMovedRef.current) return;
    initialFitDoneRef.current = true;

    if (framing === "follow" && !first && driver) {
      map.panTo([driver.lat, driver.lng], { animate: true, duration: 1 });
    } else if (points.length === 1) {
      map.setView(points[0], 15, { animate: false });
    } else {
      // Not animated: an animated zoom leaves a timer that can fire after the map
      // is torn down (see RouteMapPreview). Panning after the fit is still smooth.
      map.fitBounds(L.latLngBounds(points), { padding: [70, 70], maxZoom: 16, animate: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, pointsKey, framing]);

  return null;
}

export default function TripMap({ driver, stops, origin, destination, framing = "fit", driverLabel = "Driver", routeLine, landmarks = [] }: TripMapProps) {
  const points: [number, number][] = [];
  if (driver) points.push([driver.lat, driver.lng]);
  stops.forEach((s) => points.push([s.lat, s.lng]));
  if (points.length === 0 && origin) points.push([origin.lat, origin.lng]);
  if (points.length === 0 && destination) points.push([destination.lat, destination.lng]);

  return (
    <MapContainer
      center={points[0] ?? DHAKA_CENTER}
      zoom={14}
      style={{ height: "100%", width: "100%" }}
      zoomControl={false}
      attributionControl={false}
    >
      <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} />
      {routeLine && routeLine.length > 2 ? (
        <>
          <Polyline positions={routeLine} pathOptions={{ color: "#ffffff", weight: 10, opacity: 0.95, lineCap: "round", lineJoin: "round" }} />
          <Polyline positions={routeLine} pathOptions={{ color: "#111827", weight: 5, opacity: 0.85, lineCap: "round", lineJoin: "round" }} />
        </>
      ) : origin && destination && (
        <>
          <Polyline positions={[[origin.lat, origin.lng], [destination.lat, destination.lng]]} pathOptions={{ color: "#0f172a", weight: 7, opacity: 0.55 }} />
          <Polyline positions={[[origin.lat, origin.lng], [destination.lat, destination.lng]]} pathOptions={{ color: "#ffffff", weight: 3.5 }} />
        </>
      )}
      {landmarks.map((lm, i) => (
        <Marker key={lm.id} position={[lm.lat, lm.lng]} icon={landmarkIcon(i + 1)} zIndexOffset={300}>
          <Tooltip permanent direction="top" offset={[0, -12]} className="rm-landmark-label">
            {lm.name}
          </Tooltip>
        </Marker>
      ))}
      {destination && <Marker position={[destination.lat, destination.lng]} icon={destIcon} />}
      {stops.map((s, i) => (
        <Marker key={`${s.label}-${i}`} position={[s.lat, s.lng]} icon={stopIcon(s.label)} />
      ))}
      {driver && <Marker position={[driver.lat, driver.lng]} icon={carIcon(driver.heading)} title={driverLabel} />}
      <Camera points={points} framing={framing} driver={driver} />
    </MapContainer>
  );
}
