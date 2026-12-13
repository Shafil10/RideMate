import { haversineKm, type LatLng } from "../lib/geo.js";
import { bfs, dfs, ids, ucs, type SearchProblem } from "./search.js";
import { geneticOrder } from "./genetic.js";

// Plans the order a driver should visit their passengers' pickup and drop-off
// points: a travelling-salesman problem from the ride's start to its end, with
// the constraint that each passenger is picked up before being dropped off.
//
// Small trips are solved exactly with uniform-cost search over the state space
// (where am I, which stops are done). The other uninformed searches run on the
// same problem for comparison, and a genetic algorithm handles trips too big for
// exact search.

export interface PlanStop {
  bookingId: string;
  riderName: string;
  kind: "pickup" | "dropoff";
  label: string;
  lat: number;
  lng: number;
}

export interface AlgorithmRun {
  algorithm: "UCS" | "BFS" | "DFS" | "IDS" | "GA";
  km: number;
  nodesExpanded: number;
  optimal: boolean;
}

export interface StopPlan {
  stops: PlanStop[];
  totalKm: number;
  bookingOrderKm: number;
  savedKm: number;
  solvedBy: "UCS" | "GA";
  comparison: AlgorithmRun[];
}

// Straight-line km x 1.3 — the usual city detour factor — as the road distance estimate.
const roadKm = (a: LatLng, b: LatLng) => haversineKm(a.lat, a.lng, b.lat, b.lng) * 1.3;
const round1 = (x: number) => Math.round(x * 10) / 10;

const EXACT_LIMIT = 12; // stops; UCS state space is stops x 2^stops
const COMPARE_LIMIT = 8; // stops; DFS/IDS without memory grow factorially

interface State {
  at: number; // -1 = ride start, stops.length = ride end
  mask: number;
}

export function planStops(start: LatLng, end: LatLng, stops: PlanStop[]): StopPlan {
  const n = stops.length;
  const pickupOf = new Map<number, number>(); // dropoff index -> pickup index
  stops.forEach((s, i) => {
    if (s.kind === "dropoff") {
      const p = stops.findIndex((o) => o.kind === "pickup" && o.bookingId === s.bookingId);
      if (p >= 0) pickupOf.set(i, p);
    }
  });
  const point = (i: number): LatLng => (i === -1 ? start : i === n ? end : stops[i]);

  const tourKm = (order: number[]) => {
    let km = 0;
    let prev = -1;
    for (const i of order) {
      km += roadKm(point(prev), point(i));
      prev = i;
    }
    return km + roadKm(point(prev), end);
  };

  const full = (1 << n) - 1;
  const problem: SearchProblem<State> = {
    start: { at: -1, mask: 0 },
    isGoal: (s) => s.at === n,
    key: (s) => `${s.at}|${s.mask}`,
    successors: (s) => {
      if (s.at === n) return [];
      if (s.mask === full) return [{ state: { at: n, mask: s.mask }, cost: roadKm(point(s.at), end) }];
      const out: { state: State; cost: number }[] = [];
      for (let i = 0; i < n; i++) {
        if (s.mask & (1 << i)) continue;
        const p = pickupOf.get(i);
        if (p !== undefined && !(s.mask & (1 << p))) continue; // drop-off before pickup
        out.push({ state: { at: i, mask: s.mask | (1 << i) }, cost: roadKm(point(s.at), point(i)) });
      }
      return out;
    },
  };
  const orderOf = (path: State[]) => path.map((s) => s.at).filter((i) => i >= 0 && i < n);

  const bookingOrder = [
    ...stops.map((s, i) => (s.kind === "pickup" ? i : -1)).filter((i) => i >= 0),
    ...stops.map((s, i) => (s.kind === "dropoff" ? i : -1)).filter((i) => i >= 0),
  ];
  const bookingOrderKm = tourKm(bookingOrder);

  const precedence = [...pickupOf.entries()].map(([drop, pick]) => [pick, drop] as [number, number]);
  const ga = geneticOrder(n, tourKm, precedence, { generations: n <= 4 ? 40 : 120 });
  const comparison: AlgorithmRun[] = [];

  let best = ga.order;
  let solvedBy: StopPlan["solvedBy"] = "GA";
  if (n <= EXACT_LIMIT) {
    const u = ucs(problem);
    if (u.path) {
      best = orderOf(u.path);
      solvedBy = "UCS";
      comparison.push({ algorithm: "UCS", km: round1(u.cost), nodesExpanded: u.expanded, optimal: true });
    }
  }
  if (n <= COMPARE_LIMIT) {
    for (const [name, run] of [["BFS", bfs], ["DFS", dfs], ["IDS", ids]] as const) {
      const r = run(problem);
      if (r.path) comparison.push({ algorithm: name, km: round1(tourKm(orderOf(r.path))), nodesExpanded: r.expanded, optimal: false });
    }
  }
  comparison.push({ algorithm: "GA", km: round1(ga.cost), nodesExpanded: ga.evaluations, optimal: false });

  const totalKm = tourKm(best);
  return {
    stops: best.map((i) => stops[i]),
    totalKm: round1(totalKm),
    bookingOrderKm: round1(bookingOrderKm),
    savedKm: round1(Math.max(0, bookingOrderKm - totalKm)),
    solvedBy,
    comparison,
  };
}
