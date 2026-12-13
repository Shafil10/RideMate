import { useState } from "react";
import { ChevronDown, Sparkles } from "lucide-react";
import type { StopPlan } from "../../lib/api";

const ALGORITHM_NAMES: Record<StopPlan["comparison"][number]["algorithm"], string> = {
  UCS: "Uniform-cost search",
  BFS: "Breadth-first search",
  DFS: "Depth-first search",
  IDS: "Iterative deepening",
  GA: "Genetic algorithm",
};

// The driver's best order for pickups and drop-offs, with how it was worked out.
export default function StopPlanCard({ plan }: { plan: StopPlan }) {
  const [showHow, setShowHow] = useState(false);
  return (
    <section className="flex flex-col gap-2.5 rounded-2xl bg-violet-50 p-3.5" aria-label="AI stop order">
      <div className="flex items-start gap-2">
        <Sparkles size={16} className="mt-0.5 shrink-0 text-violet-600" />
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-violet-950">AI stop order</h2>
          <p className="text-xs text-violet-900/80">
            About {plan.totalKm} km in total
            {plan.savedKm >= 0.1 ? `, ${plan.savedKm} km shorter than going in booking order.` : " — booking order is already the shortest."}
          </p>
        </div>
      </div>

      <ol className="flex flex-col gap-1.5">
        {plan.stops.map((stop, i) => (
          <li key={`${stop.bookingId}-${stop.kind}`} className="flex items-center gap-2.5 rounded-xl bg-white px-3 py-2">
            <span className="h-6 w-6 shrink-0 rounded-full bg-violet-600 text-[11px] font-bold text-white flex items-center justify-center">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold text-text">
                {stop.kind === "pickup" ? "Pick up" : "Drop off"} {stop.riderName.split(" ")[0]}
              </div>
              <div className="truncate text-[11px] text-text-muted">{stop.label}</div>
            </div>
          </li>
        ))}
      </ol>

      <button
        type="button"
        onClick={() => setShowHow((v) => !v)}
        aria-expanded={showHow}
        className="flex items-center gap-1 self-start text-[11px] font-semibold text-violet-700"
      >
        How this was planned <ChevronDown size={13} className={showHow ? "rotate-180" : ""} />
      </button>
      {showHow && (
        <div className="rounded-xl bg-white p-2.5 text-[11px] text-text-muted">
          <p className="mb-1.5">
            Solved as a travelling-salesman problem where each passenger is picked up before being dropped off. Used:{" "}
            <strong className="text-text">{ALGORITHM_NAMES[plan.solvedBy]}</strong>.
          </p>
          <table className="w-full text-left">
            <thead>
              <tr className="text-text">
                <th className="font-semibold">Algorithm</th>
                <th className="font-semibold">Route</th>
                <th className="font-semibold">Work</th>
              </tr>
            </thead>
            <tbody>
              {plan.comparison.map((c) => (
                <tr key={c.algorithm}>
                  <td>{ALGORITHM_NAMES[c.algorithm]}</td>
                  <td>
                    {c.km} km{c.optimal ? " (optimal)" : ""}
                  </td>
                  <td>
                    {c.nodesExpanded} {c.algorithm === "GA" ? "evaluations" : "nodes"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
