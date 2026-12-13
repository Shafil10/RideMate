// Fuzzy logic for ride matching.
//
// "Is a 300 m walk near?" has no crisp answer, so each input is described by fuzzy
// sets (near / medium / far ...) with membership degrees in [0, 1]. A Mamdani
// inference system combines them with IF-THEN rules (AND = min, rule output
// clipped at its firing strength, outputs aggregated with max) and turns the
// resulting fuzzy "match quality" back into one number by centroid defuzzification.

export type Membership = (x: number) => number;

// Triangle with feet at a and c and peak at b.
export const tri = (a: number, b: number, c: number): Membership => (x) =>
  x <= a || x >= c ? 0 : x === b ? 1 : x < b ? (x - a) / (b - a) : (c - x) / (c - b);

// Trapezoid flat between b and c. Use -Infinity / Infinity for open shoulders.
export const trap = (a: number, b: number, c: number, d: number): Membership => (x) => {
  if (x < a || x > d) return 0;
  if (x >= b && x <= c) return 1;
  return x < b ? (x - a) / (b - a) : (d - x) / (d - c);
};

export type FuzzyVariable<T extends string> = Record<T, Membership>;

export function fuzzify<T extends string>(variable: FuzzyVariable<T>, x: number): Record<T, number> {
  const out = {} as Record<T, number>;
  for (const k of Object.keys(variable) as T[]) out[k] = Math.max(0, Math.min(1, variable[k](x)));
  return out;
}

// ---- linguistic variables ------------------------------------------------------

// Total walking: to where the car passes + from where it drops you, metres.
export const WALK = {
  near: trap(-Infinity, -Infinity, 150, 400),
  medium: tri(200, 500, 900),
  far: trap(600, 1100, Infinity, Infinity),
};
// |departure - wanted time|, minutes.
export const TIMING = {
  onTime: trap(-Infinity, -Infinity, 10, 25),
  close: tri(10, 30, 60),
  off: trap(40, 75, Infinity, Infinity),
};
// fare / typical fair fare.
export const PRICE = {
  cheap: trap(-Infinity, -Infinity, 0.8, 0.95),
  fair: tri(0.8, 1, 1.25),
  expensive: trap(1.1, 1.4, Infinity, Infinity),
};
// Driver's star rating (unknown drivers are treated as average).
export const RATING = {
  low: trap(-Infinity, -Infinity, 3, 3.8),
  average: tri(3.2, 4, 4.6),
  high: trap(4.2, 4.7, Infinity, Infinity),
};
// Output: match quality, 0-100.
export const QUALITY = {
  poor: trap(-Infinity, -Infinity, 15, 35),
  fair: tri(25, 45, 65),
  good: tri(50, 70, 85),
  excellent: trap(75, 90, Infinity, Infinity),
};

type Q = keyof typeof QUALITY;
interface Inputs {
  walk: Record<keyof typeof WALK, number>;
  timing: Record<keyof typeof TIMING, number>;
  price: Record<keyof typeof PRICE, number>;
  rating: Record<keyof typeof RATING, number>;
}

// The rule base. Each rule: firing strength (AND = min) -> output set.
export const MATCH_RULES: { text: string; fire: (i: Inputs) => number; then: Q }[] = [
  { text: "IF walk is near AND timing is onTime THEN excellent", fire: (i) => Math.min(i.walk.near, i.timing.onTime), then: "excellent" },
  { text: "IF walk is near AND timing is close THEN good", fire: (i) => Math.min(i.walk.near, i.timing.close), then: "good" },
  { text: "IF walk is medium AND timing is onTime THEN good", fire: (i) => Math.min(i.walk.medium, i.timing.onTime), then: "good" },
  { text: "IF walk is medium AND timing is close THEN fair", fire: (i) => Math.min(i.walk.medium, i.timing.close), then: "fair" },
  { text: "IF walk is far THEN poor", fire: (i) => i.walk.far, then: "poor" },
  { text: "IF timing is off THEN poor", fire: (i) => i.timing.off, then: "poor" },
  { text: "IF rating is high AND price is cheap THEN excellent", fire: (i) => Math.min(i.rating.high, i.price.cheap), then: "excellent" },
  { text: "IF rating is high AND price is fair THEN good", fire: (i) => Math.min(i.rating.high, i.price.fair), then: "good" },
  { text: "IF rating is average AND price is fair THEN fair", fire: (i) => Math.min(i.rating.average, i.price.fair), then: "fair" },
  { text: "IF rating is low THEN poor", fire: (i) => i.rating.low, then: "poor" },
  { text: "IF price is expensive THEN fair", fire: (i) => i.price.expensive, then: "fair" },
];

export interface MatchInput {
  walkM: number;
  minutesOff: number;
  priceRatio: number;
  rating: number;
}

// Mamdani inference + centroid defuzzification. Returns a 0-100 score.
export function fuzzyMatchScore(input: MatchInput): number {
  const inputs: Inputs = {
    walk: fuzzify(WALK, input.walkM),
    timing: fuzzify(TIMING, Math.abs(input.minutesOff)),
    price: fuzzify(PRICE, input.priceRatio),
    rating: fuzzify(RATING, input.rating),
  };
  const strength: Record<Q, number> = { poor: 0, fair: 0, good: 0, excellent: 0 };
  for (const rule of MATCH_RULES) strength[rule.then] = Math.max(strength[rule.then], rule.fire(inputs));

  let num = 0;
  let den = 0;
  for (let x = 0; x <= 100; x += 1) {
    let mu = 0;
    for (const q of Object.keys(QUALITY) as Q[]) mu = Math.max(mu, Math.min(strength[q], QUALITY[q](x)));
    num += x * mu;
    den += mu;
  }
  return den === 0 ? 50 : Math.round(num / den);
}
