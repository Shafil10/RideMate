import { backwardChain, forwardChain, type Rule } from "./expertSystem.js";

// Driver trust assessment: a rule-based expert system over a driver's record.
// Ratings and ride history are uncertain evidence, so every fact carries a
// certainty factor, and ride completion is estimated with Bayesian reasoning.

export interface DriverRecord {
  ratingAverage: number | null;
  ratingCount: number;
  ridesCompleted: number;
  ridesCancelled: number;
  hasVehicleDetails: boolean;
}

export interface TrustAssessment {
  level: "high" | "good" | "unknown" | "caution";
  // Certainty factor that the driver is trustworthy, in [-1, 1].
  certainty: number;
  // Bayesian estimate of the chance this driver completes a ride they post.
  completionChance: number;
  reasons: string[];
}

export const TRUST_RULES: Rule[] = [
  { id: "R1", if: ["well_rated", "experienced"], then: "trustworthy", cf: 0.85, because: "Rated well across many completed rides" },
  { id: "R2", if: ["well_rated"], then: "trustworthy", cf: 0.5, because: "Passengers rate this driver highly" },
  { id: "R3", if: ["reliable_history"], then: "trustworthy", cf: 0.6, because: "Rarely cancels rides" },
  { id: "R4", if: ["verified_student", "vehicle_registered"], then: "identity_confirmed", cf: 0.95, because: "Verified university email and registered vehicle" },
  { id: "R5", if: ["identity_confirmed"], then: "trustworthy", cf: 0.2, because: "Identity confirmed" },
  { id: "R6", if: ["poorly_rated"], then: "trustworthy", cf: -0.8, priority: 10, because: "Several low ratings from passengers" },
  { id: "R7", if: ["often_cancels"], then: "trustworthy", cf: -0.7, priority: 10, because: "Cancels a lot of rides" },
];

// Bayesian estimate of P(completes a ride) with a Beta(3, 1) prior — new drivers
// start at 75%, and each completed or cancelled ride moves the estimate.
export function completionChance(completed: number, cancelled: number, priorA = 3, priorB = 1): number {
  return (completed + priorA) / (completed + cancelled + priorA + priorB);
}

// Turns raw numbers into uncertain facts (certainty factors).
export function evidence(d: DriverRecord): Record<string, number> {
  const p = completionChance(d.ridesCompleted, d.ridesCancelled);
  // Few ratings = weak evidence, so the CF is scaled by how many there are.
  const ratingWeight = Math.min(1, d.ratingCount / 5);
  const avg = d.ratingAverage ?? 0;
  return {
    verified_student: 1, // signup requires a verified university email
    vehicle_registered: d.hasVehicleDetails ? 1 : 0,
    well_rated: d.ratingCount > 0 ? Math.max(0, (avg - 3.5) / 1.5) * ratingWeight : 0,
    poorly_rated: d.ratingCount > 0 ? Math.max(0, (3.5 - avg) / 1.5) * ratingWeight : 0,
    experienced: Math.min(1, d.ridesCompleted / 10),
    // Map P(complete) onto [-1, 1]: 90%+ is good evidence, 60% or less is bad.
    reliable_history: Math.max(0, (p - 0.75) / 0.2),
    often_cancels: Math.max(0, (0.75 - p) / 0.2),
  };
}

export function assessTrust(d: DriverRecord): TrustAssessment {
  const facts = evidence(d);
  const { facts: memory, trace } = forwardChain(facts, TRUST_RULES);
  const certainty = Math.round((memory.get("trustworthy") ?? 0) * 100) / 100;
  const level = certainty >= 0.6 ? "high" : certainty >= 0.3 ? "good" : certainty > -0.2 ? "unknown" : "caution";
  const reasons = trace.filter((f) => f.conclusion === "trustworthy").map((f) => f.because);
  return { level, certainty, completionChance: Math.round(completionChance(d.ridesCompleted, d.ridesCancelled) * 100) / 100, reasons };
}

// Same question answered goal-first — used to explain "why is this driver trusted?".
export function explainTrust(d: DriverRecord) {
  const trace: ReturnType<typeof forwardChain>["trace"] = [];
  const certainty = backwardChain("trustworthy", evidence(d), TRUST_RULES, trace);
  return { certainty: Math.round(certainty * 100) / 100, trace };
}
