import { useState } from "react";
import clsx from "clsx";
import { ChevronDown, Clock3, MapPin, ShieldCheck, Sparkles } from "lucide-react";
import type { JourneyGuide, JourneyRoute } from "../../lib/api";
import { Skeleton } from "../ui";
import { hapticTap } from "../../lib/haptics";
import { shortPlace } from "../../lib/places";

interface JourneyGuidePanelProps {
  route: JourneyRoute | null;
  guide: JourneyGuide | null;
  loadingGuide: boolean;
  originLabel: string;
  destinationLabel: string;
  selectedLandmarkId?: string | null;
  onSelectLandmark?: (id: string | null) => void;
  defaultExpanded?: boolean;
  // Hide the meeting-point tip where it doesn't apply (e.g. a trip already under way).
  showMeetingTip?: boolean;
}

const TRAFFIC: Record<JourneyRoute["traffic"], { label: string; className: string }> = {
  light: { label: "Light traffic", className: "bg-primary-light text-primary-dark" },
  moderate: { label: "Moderate traffic", className: "bg-accent-light text-amber-800" },
  heavy: { label: "Heavy traffic", className: "bg-danger-light text-danger" },
};

type Row =
  | { kind: "road"; km: number; name: string }
  | { kind: "landmark"; km: number; id: string; n: number; name: string; hint: string; minutes: number };

// The AI journey guide as a timeline a passenger can follow: where it starts, the
// roads it takes, numbered landmarks (matching the pins on the map) with how far
// into the trip each one comes, and where it ends.
export default function JourneyGuidePanel({
  route,
  guide,
  loadingGuide,
  originLabel,
  destinationLabel,
  selectedLandmarkId,
  onSelectLandmark,
  defaultExpanded = true,
  showMeetingTip = true,
}: JourneyGuidePanelProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const r = guide?.route ?? route;

  if (!r && !loadingGuide) return null;

  const rows: Row[] = guide
    ? [
        ...guide.roads.map((road) => ({ kind: "road" as const, km: road.kmFromStart, name: road.name })),
        ...guide.landmarks.map((lm, i) => ({
          kind: "landmark" as const,
          km: lm.kmFromStart,
          id: lm.id,
          n: i + 1,
          name: lm.name,
          hint: lm.hint,
          minutes: lm.minutesFromStart,
        })),
      ].sort((a, b) => a.km - b.km || (a.kind === "road" ? -1 : 1))
    : [];

  const landmarkCount = guide?.landmarks.length ?? 0;

  return (
    <section aria-label="AI journey guide" className="rounded-2xl border border-border/70 bg-card overflow-hidden">
      <button
        type="button"
        onClick={() => {
          hapticTap();
          setExpanded((v) => !v);
        }}
        aria-expanded={expanded}
        className="w-full flex items-center gap-3 px-4 pt-4 pb-3 text-left"
      >
        <span className="h-9 w-9 shrink-0 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-500 text-white flex items-center justify-center">
          <Sparkles size={17} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold text-text">AI journey guide</span>
          <span className="block text-xs text-text-muted truncate">
            {r ? (
              <>
                {r.durationMin} min · {r.distanceKm} km
                {guide ? ` · ${landmarkCount} landmark${landmarkCount === 1 ? "" : "s"}` : " · finding landmarks…"}
              </>
            ) : (
              "Planning your route…"
            )}
          </span>
        </span>
        <ChevronDown size={18} className={clsx("text-text-muted transition-transform shrink-0", expanded && "rotate-180")} />
      </button>

      {expanded && (
        <div className="px-4 pb-4 flex flex-col gap-4">
          {r && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={clsx("rounded-full px-2.5 py-1 text-[11px] font-bold", TRAFFIC[r.traffic].className)}>
                {TRAFFIC[r.traffic].label}
              </span>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                ~{r.freeFlowMin} min on empty roads
              </span>
              {r.source === "straight-line" && (
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">Approximate route</span>
              )}
            </div>
          )}

          {guide ? (
            <p className="text-sm leading-relaxed text-text">{guide.summary}</p>
          ) : (
            <div className="flex flex-col gap-2" aria-live="polite">
              <span className="text-xs font-semibold text-violet-700">AI is mapping landmarks along your route…</span>
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-11/12" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          )}

          <ol className="relative flex flex-col">
            <TimelineRow marker={<span className="h-3 w-3 rounded-full bg-text ring-4 ring-slate-100" />} first>
              <div className="text-sm font-bold text-text">{shortPlace(originLabel)}</div>
              <div className="text-[11px] text-text-muted">Start</div>
            </TimelineRow>

            {rows.map((row) =>
              row.kind === "road" ? (
                <TimelineRow key={`road-${row.name}-${row.km}`} marker={<span className="h-1.5 w-1.5 rounded-full bg-slate-300" />}>
                  <div className="text-xs text-text-muted">
                    via <span className="font-semibold text-slate-700">{row.name}</span>
                  </div>
                </TimelineRow>
              ) : (
                <TimelineRow
                  key={row.id}
                  marker={
                    <span
                      className={clsx(
                        "h-6 w-6 rounded-full border-2 text-[11px] font-extrabold flex items-center justify-center",
                        selectedLandmarkId === row.id ? "bg-primary border-primary text-white" : "bg-white border-primary text-text",
                      )}
                    >
                      {row.n}
                    </span>
                  }
                >
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      onSelectLandmark?.(selectedLandmarkId === row.id ? null : row.id);
                    }}
                    className={clsx(
                      "w-full -mx-2 px-2 py-1 rounded-xl text-left transition-colors",
                      selectedLandmarkId === row.id ? "bg-primary-light/70" : "active:bg-slate-100",
                    )}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-bold text-text">{row.name}</span>
                      <span className="shrink-0 text-[11px] font-semibold text-text-muted">+{row.minutes} min</span>
                    </div>
                    {row.hint && <div className="text-xs text-text-muted mt-0.5 leading-snug">{row.hint}</div>}
                  </button>
                </TimelineRow>
              ),
            )}

            {!guide && loadingGuide && (
              <TimelineRow marker={<span className="h-1.5 w-1.5 rounded-full bg-slate-300" />}>
                <Skeleton className="h-3 w-40 my-1" />
              </TimelineRow>
            )}

            <TimelineRow marker={<span className="h-3 w-3 rounded-[3px] bg-text ring-4 ring-slate-100" />} last>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-bold text-text">{shortPlace(destinationLabel)}</span>
                {r && <span className="shrink-0 text-[11px] font-semibold text-text-muted">~{r.durationMin} min</span>}
              </div>
              <div className="text-[11px] text-text-muted">Drop-off</div>
            </TimelineRow>
          </ol>

          {guide && (
            <div className="flex flex-col gap-2 rounded-xl bg-slate-50 p-3">
              <Tip icon={<Clock3 size={14} />} text={guide.tips.departure} />
              {showMeetingTip && <Tip icon={<MapPin size={14} />} text={guide.tips.meetingPoint} />}
              <Tip icon={<ShieldCheck size={14} />} text={guide.tips.safety} />
            </div>
          )}

          {guide && !guide.aiPowered && (
            <p className="text-[11px] text-text-muted">AI is unavailable right now — showing the basic route without landmarks.</p>
          )}
        </div>
      )}
    </section>
  );
}

function TimelineRow({ marker, children, first, last }: { marker: React.ReactNode; children: React.ReactNode; first?: boolean; last?: boolean }) {
  return (
    <li className="relative flex gap-3 min-h-8">
      <div className="relative w-6 shrink-0 flex justify-center">
        {!first && <span className="absolute left-1/2 -translate-x-1/2 top-0 h-1/2 w-0.5 bg-slate-200" aria-hidden />}
        {!last && <span className="absolute left-1/2 -translate-x-1/2 top-1/2 bottom-0 w-0.5 bg-slate-200" aria-hidden />}
        <span className="relative z-[1] self-center flex items-center justify-center">{marker}</span>
      </div>
      <div className="min-w-0 flex-1 py-1.5">{children}</div>
    </li>
  );
}

function Tip({ icon, text }: { icon: React.ReactNode; text: string }) {
  if (!text) return null;
  return (
    <div className="flex gap-2 text-xs leading-snug text-slate-700">
      <span className="mt-0.5 shrink-0 text-violet-600">{icon}</span>
      <span>{text}</span>
    </div>
  );
}
