// A small rule-based expert system shell, MYCIN-style.
//
// - Knowledge base: production rules "IF a AND b THEN c (CF)".
// - Working memory: facts with a certainty factor in [-1, 1] (1 = definitely true,
//   -1 = definitely false, 0 = unknown).
// - Inference: forward chaining (data-driven: fire every rule whose premises hold
//   until nothing new can be concluded) and backward chaining (goal-driven: to
//   establish a goal, try to establish the premises of the rules that conclude it).
// - Conflict resolution: when several rules are ready to fire in the same cycle,
//   pick by specificity (more premises first), then priority, then rule order;
//   a rule fires at most once (refractoriness).
// - Uncertainty: CF(premise) = min of the premises' CFs; CF(conclusion) =
//   CF(premise) x CF(rule); several rules with the same conclusion combine with
//   the MYCIN combination formula.

export interface Rule {
  id: string;
  if: string[];
  then: string;
  cf: number;
  priority?: number;
  // Plain-language reason shown to users when the rule fires.
  because: string;
}

export interface Firing {
  ruleId: string;
  conclusion: string;
  cf: number;
  because: string;
}

// A premise only counts as satisfied when it's believed reasonably strongly —
// MYCIN's 0.2 threshold, so weak evidence can't trigger a rule.
export const CF_THRESHOLD = 0.2;

export function combineCF(a: number, b: number): number {
  if (a >= 0 && b >= 0) return a + b * (1 - a);
  if (a < 0 && b < 0) return a + b * (1 + a);
  return (a + b) / (1 - Math.min(Math.abs(a), Math.abs(b)));
}

const clampCF = (x: number) => Math.max(-1, Math.min(1, x));

function premiseCF(rule: Rule, facts: Map<string, number>): number {
  return Math.min(...rule.if.map((p) => facts.get(p) ?? 0));
}

// Orders the conflict set: most specific rule first, then highest priority, then
// the order the rules were written in.
export function resolveConflicts(conflictSet: Rule[], rules: Rule[]): Rule[] {
  return [...conflictSet].sort(
    (a, b) =>
      b.if.length - a.if.length ||
      (b.priority ?? 0) - (a.priority ?? 0) ||
      rules.indexOf(a) - rules.indexOf(b),
  );
}

export function forwardChain(initial: Record<string, number>, rules: Rule[]): { facts: Map<string, number>; trace: Firing[] } {
  const facts = new Map(Object.entries(initial).map(([k, v]) => [k, clampCF(v)]));
  const fired = new Set<string>();
  const trace: Firing[] = [];

  for (;;) {
    const conflictSet = rules.filter((r) => !fired.has(r.id) && premiseCF(r, facts) >= CF_THRESHOLD);
    if (conflictSet.length === 0) break;
    const rule = resolveConflicts(conflictSet, rules)[0];
    fired.add(rule.id);
    const cf = clampCF(premiseCF(rule, facts) * rule.cf);
    const prior = facts.get(rule.then);
    facts.set(rule.then, prior === undefined ? cf : clampCF(combineCF(prior, cf)));
    trace.push({ ruleId: rule.id, conclusion: rule.then, cf, because: rule.because });
  }
  return { facts, trace };
}

// Goal-driven: returns the CF of `goal`, working backwards through the rules that
// conclude it. Facts not concluded by any rule come from the initial evidence.
export function backwardChain(
  goal: string,
  initial: Record<string, number>,
  rules: Rule[],
  trace: Firing[] = [],
  visiting = new Set<string>(),
): number {
  const supporting = rules.filter((r) => r.then === goal);
  if (supporting.length === 0 || visiting.has(goal)) return clampCF(initial[goal] ?? 0);
  visiting.add(goal);

  let result: number | undefined = initial[goal];
  for (const rule of resolveConflicts(supporting, rules)) {
    const premise = Math.min(...rule.if.map((p) => backwardChain(p, initial, rules, trace, visiting)));
    if (premise < CF_THRESHOLD) continue;
    const cf = clampCF(premise * rule.cf);
    trace.push({ ruleId: rule.id, conclusion: goal, cf, because: rule.because });
    result = result === undefined ? cf : combineCF(result, cf);
  }
  visiting.delete(goal);
  return clampCF(result ?? 0);
}
