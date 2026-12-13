// ID3 decision tree learner (entropy / information gain) on categorical features,
// used to predict where a passenger is likely heading from when they travel.

export type Example<F extends string> = { features: Record<F, string>; label: string };

export type TreeNode<F extends string> =
  | { kind: "leaf"; label: string; confidence: number; samples: number }
  | { kind: "split"; feature: F; branches: Record<string, TreeNode<F>>; fallback: TreeNode<F>; samples: number };

export function entropy(labels: string[]): number {
  const counts = new Map<string, number>();
  for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1);
  let h = 0;
  for (const c of counts.values()) {
    const p = c / labels.length;
    h -= p * Math.log2(p);
  }
  return h;
}

export function informationGain<F extends string>(examples: Example<F>[], feature: F): number {
  const groups = new Map<string, string[]>();
  for (const e of examples) {
    const v = e.features[feature];
    groups.set(v, [...(groups.get(v) ?? []), e.label]);
  }
  let remainder = 0;
  for (const labels of groups.values()) remainder += (labels.length / examples.length) * entropy(labels);
  return entropy(examples.map((e) => e.label)) - remainder;
}

function majority<F extends string>(examples: Example<F>[]): TreeNode<F> {
  const counts = new Map<string, number>();
  for (const e of examples) counts.set(e.label, (counts.get(e.label) ?? 0) + 1);
  const [label, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return { kind: "leaf", label, confidence: count / examples.length, samples: examples.length };
}

export function id3<F extends string>(examples: Example<F>[], features: F[], minGain = 0.01): TreeNode<F> {
  const leaf = majority(examples);
  if (leaf.kind === "leaf" && leaf.confidence === 1) return leaf;
  if (features.length === 0) return leaf;

  const gains = features.map((f) => ({ f, gain: informationGain(examples, f) })).sort((a, b) => b.gain - a.gain);
  if (gains[0].gain < minGain) return leaf;

  const feature = gains[0].f;
  const rest = features.filter((f) => f !== feature);
  const branches: Record<string, TreeNode<F>> = {};
  for (const value of new Set(examples.map((e) => e.features[feature]))) {
    branches[value] = id3(examples.filter((e) => e.features[feature] === value), rest, minGain);
  }
  return { kind: "split", feature, branches, fallback: leaf, samples: examples.length };
}

export function classify<F extends string>(tree: TreeNode<F>, features: Record<F, string>): { label: string; confidence: number; path: string[] } {
  const path: string[] = [];
  let node = tree;
  while (node.kind === "split") {
    const value = features[node.feature];
    path.push(`${node.feature} = ${value}`);
    node = node.branches[value] ?? node.fallback;
  }
  return { label: node.label, confidence: node.confidence, path };
}

// ---- next-trip prediction ------------------------------------------------------

export type TripFeature = "dayType" | "timeOfDay" | "from";

const dhakaParts = (d: Date) => {
  const parts = new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "numeric", hourCycle: "h23", timeZone: "Asia/Dhaka" }).formatToParts(d);
  return {
    weekday: parts.find((p) => p.type === "weekday")!.value,
    hour: Number(parts.find((p) => p.type === "hour")!.value),
  };
};

// Bangladesh's weekend is Friday and Saturday.
export function tripFeatures(when: Date, from: string): Record<TripFeature, string> {
  const { weekday, hour } = dhakaParts(when);
  return {
    dayType: weekday === "Fri" || weekday === "Sat" ? "weekend" : "weekday",
    timeOfDay: hour >= 5 && hour < 11 ? "morning" : hour >= 11 && hour < 15 ? "midday" : hour >= 15 && hour < 20 ? "evening" : "night",
    from,
  };
}

export interface PastTrip {
  when: Date;
  from: string;
  to: string;
}

export function predictNextTrip(history: PastTrip[], now: Date, from = "unknown") {
  if (history.length < 3) return null;
  const examples = history.map((t) => ({ features: tripFeatures(t.when, t.from), label: t.to }));
  const features: TripFeature[] = from === "unknown" ? ["dayType", "timeOfDay"] : ["dayType", "timeOfDay", "from"];
  const tree = id3(examples, features);
  const { label, confidence, path } = classify(tree, tripFeatures(now, from));
  return { destination: label, confidence: Math.round(confidence * 100) / 100, path, trainedOn: examples.length };
}
