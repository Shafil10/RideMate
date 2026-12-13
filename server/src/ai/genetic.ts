// A genetic algorithm for ordering stops (a travelling-salesman tour with the
// rule that each passenger is picked up before they're dropped off).
//
// Chromosome: a permutation of stop indices. Fitness: 1 / tour length.
// Steps: random initial population -> repeat { selection (tournament),
// crossover (order crossover, OX1), mutation (swap), repair (fix pickup/drop-off
// order), elitism (keep the best) } for a fixed number of generations.

export interface GAOptions {
  populationSize?: number;
  generations?: number;
  crossoverRate?: number;
  mutationRate?: number;
  tournamentSize?: number;
  eliteCount?: number;
  seed?: number;
}

export interface GAResult {
  order: number[];
  cost: number;
  generations: number;
  evaluations: number;
}

// Deterministic PRNG (mulberry32) so results are reproducible and testable.
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function geneticOrder(
  n: number,
  tourCost: (order: number[]) => number,
  // Pairs [before, after]: `before` must come earlier in the order than `after`.
  precedence: [number, number][],
  opts: GAOptions = {},
): GAResult {
  const { populationSize = 60, generations = 120, crossoverRate = 0.9, mutationRate = 0.2, tournamentSize = 3, eliteCount = 2, seed = 42 } = opts;
  const rand = rng(seed);
  let evaluations = 0;

  const repair = (order: number[]) => {
    // Swap any drop-off that sits before its pickup until all pairs are in order.
    for (let changed = true; changed; ) {
      changed = false;
      for (const [before, after] of precedence) {
        const i = order.indexOf(before);
        const j = order.indexOf(after);
        if (j < i) {
          [order[i], order[j]] = [order[j], order[i]];
          changed = true;
        }
      }
    }
    return order;
  };
  const fitness = (order: number[]) => {
    evaluations++;
    return 1 / (1 + tourCost(order));
  };
  const shuffle = (a: number[]) => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const tournament = (pop: { order: number[]; fit: number }[]) => {
    let best = pop[Math.floor(rand() * pop.length)];
    for (let k = 1; k < tournamentSize; k++) {
      const c = pop[Math.floor(rand() * pop.length)];
      if (c.fit > best.fit) best = c;
    }
    return best.order;
  };
  // Order crossover: copy a slice from parent A, fill the rest in parent B's order.
  const crossover = (a: number[], b: number[]) => {
    const i = Math.floor(rand() * n);
    const j = i + Math.floor(rand() * (n - i));
    const child = new Array<number>(n).fill(-1);
    for (let k = i; k <= j; k++) child[k] = a[k];
    const used = new Set(child.filter((g) => g >= 0));
    let pos = 0;
    for (const g of b) {
      if (used.has(g)) continue;
      while (child[pos] !== -1) pos++;
      child[pos] = g;
    }
    return child;
  };
  const mutate = (order: number[]) => {
    if (rand() < mutationRate && n > 1) {
      const i = Math.floor(rand() * n);
      const j = Math.floor(rand() * n);
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  };

  const base = Array.from({ length: n }, (_, i) => i);
  let pop = Array.from({ length: populationSize }, () => {
    const order = repair(shuffle([...base]));
    return { order, fit: fitness(order) };
  });

  for (let g = 0; g < generations; g++) {
    pop.sort((x, y) => y.fit - x.fit);
    const next = pop.slice(0, eliteCount);
    while (next.length < populationSize) {
      const a = tournament(pop);
      const b = tournament(pop);
      const child = repair(mutate(rand() < crossoverRate ? crossover(a, b) : [...a]));
      next.push({ order: child, fit: fitness(child) });
    }
    pop = next;
  }
  pop.sort((x, y) => y.fit - x.fit);
  return { order: pop[0].order, cost: tourCost(pop[0].order), generations, evaluations };
}
