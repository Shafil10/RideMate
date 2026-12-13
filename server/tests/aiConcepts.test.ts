import { describe, expect, it } from "vitest";
import { backwardChain, combineCF, forwardChain, resolveConflicts, type Rule } from "../src/ai/expertSystem.js";
import { assessTrust, completionChance, explainTrust } from "../src/ai/trustAdvisor.js";
import { fuzzify, fuzzyMatchScore, WALK } from "../src/ai/fuzzy.js";
import { bfs, dfs, dls, ids, ucs, type SearchProblem } from "../src/ai/search.js";
import { geneticOrder } from "../src/ai/genetic.js";
import { planStops, type PlanStop } from "../src/ai/stopPlanner.js";
import { classify, entropy, id3, informationGain, predictNextTrip } from "../src/ai/decisionTree.js";

describe("rule-based expert system", () => {
  const rules: Rule[] = [
    { id: "a", if: ["x"], then: "y", cf: 0.8, because: "x gives y" },
    { id: "b", if: ["x", "z"], then: "y", cf: 0.6, because: "x and z give y" },
    { id: "c", if: ["y"], then: "goal", cf: 0.9, because: "y gives goal" },
  ];

  it("combines certainty factors MYCIN-style", () => {
    expect(combineCF(0.6, 0.5)).toBeCloseTo(0.8);
    expect(combineCF(-0.6, -0.5)).toBeCloseTo(-0.8);
    expect(combineCF(0.6, -0.4)).toBeCloseTo(0.2 / 0.6);
  });

  it("resolves conflicts by specificity first", () => {
    expect(resolveConflicts([rules[0], rules[1]], rules)[0].id).toBe("b");
  });

  it("forward-chains to new conclusions and records the trace", () => {
    const { facts, trace } = forwardChain({ x: 1, z: 1 }, rules);
    expect(trace.map((t) => t.ruleId)).toEqual(["b", "a", "c"]);
    expect(facts.get("y")).toBeCloseTo(combineCF(0.6, 0.8));
    expect(facts.get("goal")).toBeGreaterThan(0.8);
  });

  it("backward-chains from a goal to the same answer", () => {
    const { facts } = forwardChain({ x: 1, z: 1 }, rules);
    expect(backwardChain("goal", { x: 1, z: 1 }, rules)).toBeCloseTo(facts.get("goal")!);
    expect(backwardChain("goal", { x: 0 }, rules)).toBe(0);
  });
});

describe("driver trust advisor", () => {
  it("estimates ride completion with a Bayesian prior", () => {
    expect(completionChance(0, 0)).toBeCloseTo(0.75);
    expect(completionChance(20, 0)).toBeGreaterThan(0.95);
    expect(completionChance(2, 6)).toBeLessThan(0.5);
  });

  it("trusts an experienced, well-rated driver and explains why", () => {
    const t = assessTrust({ ratingAverage: 4.8, ratingCount: 8, ridesCompleted: 15, ridesCancelled: 0, hasVehicleDetails: true });
    expect(t.level).toBe("high");
    expect(t.reasons).toContain("Rated well across many completed rides");
    expect(explainTrust({ ratingAverage: 4.8, ratingCount: 8, ridesCompleted: 15, ridesCancelled: 0, hasVehicleDetails: true }).certainty).toBeGreaterThan(0.6);
  });

  it("flags a poorly rated driver who cancels a lot", () => {
    const t = assessTrust({ ratingAverage: 2.4, ratingCount: 6, ridesCompleted: 3, ridesCancelled: 7, hasVehicleDetails: true });
    expect(t.level).toBe("caution");
    expect(t.certainty).toBeLessThan(0);
  });

  it("doesn't over-trust a brand-new driver", () => {
    expect(assessTrust({ ratingAverage: null, ratingCount: 0, ridesCompleted: 0, ridesCancelled: 0, hasVehicleDetails: true }).level).toBe("unknown");
  });
});

describe("fuzzy ride matching", () => {
  it("gives partial membership between fuzzy sets", () => {
    const m = fuzzify(WALK, 300);
    expect(m.near).toBeGreaterThan(0);
    expect(m.near).toBeLessThan(1);
    expect(m.medium).toBeGreaterThan(0);
    expect(m.far).toBe(0);
  });

  it("scores a doorstep, on-time ride above a far, late one", () => {
    const great = fuzzyMatchScore({ walkM: 100, minutesOff: 5, priceRatio: 0.9, rating: 4.8 });
    const poor = fuzzyMatchScore({ walkM: 1500, minutesOff: 90, priceRatio: 1.5, rating: 3 });
    expect(great).toBeGreaterThan(75);
    expect(poor).toBeLessThan(35);
  });
});

// A small weighted graph: S -> G, where the cheapest path is not the shortest one.
const graph: Record<string, [string, number][]> = {
  S: [["A", 1], ["G", 12]],
  A: [["B", 3], ["C", 1]],
  B: [["G", 3]],
  C: [["D", 1], ["G", 2]],
  D: [["G", 3]],
  G: [],
};
const graphProblem: SearchProblem<string> = {
  start: "S",
  isGoal: (s) => s === "G",
  key: (s) => s,
  successors: (s) => graph[s].map(([state, cost]) => ({ state, cost })),
};

describe("uninformed search", () => {
  it("BFS finds the shallowest path, UCS the cheapest", () => {
    expect(bfs(graphProblem).path).toEqual(["S", "G"]);
    const u = ucs(graphProblem);
    expect(u.path).toEqual(["S", "A", "C", "G"]);
    expect(u.cost).toBe(4);
  });

  it("DFS goes deep first; DLS respects its limit; IDS finds the shallowest goal", () => {
    expect(dfs(graphProblem).path).toEqual(["S", "A", "B", "G"]);
    expect(dls(graphProblem, 1).path).toEqual(["S", "G"]);
    expect(dls({ ...graphProblem, successors: (s) => graphProblem.successors(s).filter((x) => x.state !== "G" || s !== "S") }, 2).path).toBeNull();
    expect(ids(graphProblem).path).toEqual(["S", "G"]);
  });
});

describe("stop planning (TSP with pickup-before-drop-off)", () => {
  const start = { lat: 23.8103, lng: 90.4125 };
  const end = { lat: 23.75, lng: 90.39 };
  const stops: PlanStop[] = [
    // Booked in an awkward order: the farther passenger booked first.
    { bookingId: "b1", riderName: "Far", kind: "pickup", label: "Far pickup", lat: 23.775, lng: 90.4 },
    { bookingId: "b1", riderName: "Far", kind: "dropoff", label: "Far drop", lat: 23.752, lng: 90.391 },
    { bookingId: "b2", riderName: "Near", kind: "pickup", label: "Near pickup", lat: 23.805, lng: 90.41 },
    { bookingId: "b2", riderName: "Near", kind: "dropoff", label: "Near drop", lat: 23.765, lng: 90.395 },
  ];

  it("picks everyone up before dropping them off and beats booking order", () => {
    const plan = planStops(start, end, stops);
    expect(plan.solvedBy).toBe("UCS");
    const at = (label: string) => plan.stops.findIndex((s) => s.label === label);
    expect(at("Far pickup")).toBeLessThan(at("Far drop"));
    expect(at("Near pickup")).toBeLessThan(at("Near drop"));
    expect(at("Near pickup")).toBe(0);
    expect(plan.totalKm).toBeLessThanOrEqual(plan.bookingOrderKm);
    // UCS is optimal: no other algorithm finds a shorter tour.
    const ucsKm = plan.comparison.find((c) => c.algorithm === "UCS")!.km;
    for (const c of plan.comparison) expect(c.km).toBeGreaterThanOrEqual(ucsKm);
    expect(plan.comparison.map((c) => c.algorithm)).toEqual(["UCS", "BFS", "DFS", "IDS", "GA"]);
  });

  it("the genetic algorithm respects precedence and finds the optimum on a small trip", () => {
    const cost = (o: number[]) => o.reduce((s, x, i) => s + Math.abs(x - (o[i - 1] ?? 0)), 0);
    const r = geneticOrder(6, cost, [[0, 5], [1, 4]], { seed: 7 });
    expect(r.order.indexOf(0)).toBeLessThan(r.order.indexOf(5));
    expect(r.order.indexOf(1)).toBeLessThan(r.order.indexOf(4));
    expect(r.cost).toBe(5);
  });
});

describe("decision tree (ID3)", () => {
  it("computes entropy and information gain", () => {
    expect(entropy(["a", "a", "b", "b"])).toBeCloseTo(1);
    expect(entropy(["a", "a"])).toBe(0);
    const ex = [
      { features: { t: "am" }, label: "uni" },
      { features: { t: "am" }, label: "uni" },
      { features: { t: "pm" }, label: "home" },
      { features: { t: "pm" }, label: "home" },
    ];
    expect(informationGain(ex, "t")).toBeCloseTo(1);
    expect(classify(id3(ex, ["t"]), { t: "pm" }).label).toBe("home");
  });

  it("predicts a commuter's destination from day and time", () => {
    const at = (iso: string, to: string) => ({ when: new Date(iso), from: "x", to });
    const history = [
      at("2026-12-06T08:30:00+06:00", "NSU"), // Sun morning
      at("2026-12-07T08:40:00+06:00", "NSU"),
      at("2026-12-08T08:20:00+06:00", "NSU"),
      at("2026-12-06T17:30:00+06:00", "Home"),
      at("2026-12-07T17:45:00+06:00", "Home"),
      at("2026-12-05T12:00:00+06:00", "Mall"), // Saturday = weekend
    ];
    expect(predictNextTrip(history, new Date("2026-12-09T08:00:00+06:00"))?.destination).toBe("NSU");
    expect(predictNextTrip(history, new Date("2026-12-09T18:00:00+06:00"))?.destination).toBe("Home");
    expect(predictNextTrip(history.slice(0, 2), new Date())).toBeNull();
  });
});
