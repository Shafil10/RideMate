// Uninformed search over a generic state space: BFS, DFS, DLS, IDS and UCS.
// Each returns the path it found plus how many nodes it expanded, so they can be
// compared on the same problem (see stopPlanner.ts).

export interface SearchProblem<S> {
  start: S;
  isGoal: (s: S) => boolean;
  // Successor states with the cost of the step to each.
  successors: (s: S) => { state: S; cost: number }[];
  key: (s: S) => string;
}

export interface SearchResult<S> {
  path: S[] | null;
  cost: number;
  expanded: number;
}

interface Node<S> {
  state: S;
  parent: Node<S> | null;
  cost: number;
  depth: number;
}

function toPath<S>(n: Node<S>): S[] {
  const out: S[] = [];
  for (let c: Node<S> | null = n; c; c = c.parent) out.unshift(c.state);
  return out;
}

const result = <S>(n: Node<S> | null, expanded: number): SearchResult<S> =>
  n ? { path: toPath(n), cost: n.cost, expanded } : { path: null, cost: Infinity, expanded };

// Breadth-first: FIFO frontier; finds the shallowest goal.
export function bfs<S>(p: SearchProblem<S>): SearchResult<S> {
  const frontier: Node<S>[] = [{ state: p.start, parent: null, cost: 0, depth: 0 }];
  const seen = new Set([p.key(p.start)]);
  let expanded = 0;
  for (let i = 0; i < frontier.length; i++) {
    const n = frontier[i];
    if (p.isGoal(n.state)) return result(n, expanded);
    expanded++;
    for (const s of p.successors(n.state)) {
      const k = p.key(s.state);
      if (seen.has(k)) continue;
      seen.add(k);
      frontier.push({ state: s.state, parent: n, cost: n.cost + s.cost, depth: n.depth + 1 });
    }
  }
  return result(null, expanded);
}

// Depth-limited: DFS that stops at `limit`. limit = Infinity is plain DFS.
export function dls<S>(p: SearchProblem<S>, limit: number): SearchResult<S> & { cutoff: boolean } {
  let expanded = 0;
  let cutoff = false;
  const stack: Node<S>[] = [{ state: p.start, parent: null, cost: 0, depth: 0 }];
  while (stack.length) {
    const n = stack.pop()!;
    if (p.isGoal(n.state)) return { ...result(n, expanded), cutoff };
    if (n.depth >= limit) {
      cutoff = true;
      continue;
    }
    expanded++;
    // Push in reverse so the first successor is explored first.
    const succ = p.successors(n.state);
    for (let j = succ.length - 1; j >= 0; j--) {
      stack.push({ state: succ[j].state, parent: n, cost: n.cost + succ[j].cost, depth: n.depth + 1 });
    }
  }
  return { ...result(null, expanded), cutoff };
}

export const dfs = <S>(p: SearchProblem<S>) => dls(p, Infinity);

// Iterative deepening: DLS with limit 0, 1, 2, ... until a goal is found.
export function ids<S>(p: SearchProblem<S>, maxDepth = 50): SearchResult<S> {
  let expanded = 0;
  for (let limit = 0; limit <= maxDepth; limit++) {
    const r = dls(p, limit);
    expanded += r.expanded;
    if (r.path) return { ...r, expanded };
    if (!r.cutoff) break;
  }
  return result(null, expanded);
}

// Uniform-cost: priority queue on path cost g(n); optimal for non-negative costs.
export function ucs<S>(p: SearchProblem<S>): SearchResult<S> {
  const frontier = new MinHeap<Node<S>>((a, b) => a.cost - b.cost);
  frontier.push({ state: p.start, parent: null, cost: 0, depth: 0 });
  const best = new Map<string, number>([[p.key(p.start), 0]]);
  let expanded = 0;
  while (frontier.size) {
    const n = frontier.pop()!;
    if (n.cost > (best.get(p.key(n.state)) ?? Infinity)) continue; // stale entry
    if (p.isGoal(n.state)) return result(n, expanded);
    expanded++;
    for (const s of p.successors(n.state)) {
      const cost = n.cost + s.cost;
      const k = p.key(s.state);
      if (cost < (best.get(k) ?? Infinity)) {
        best.set(k, cost);
        frontier.push({ state: s.state, parent: n, cost, depth: n.depth + 1 });
      }
    }
  }
  return result(null, expanded);
}

class MinHeap<T> {
  private items: T[] = [];
  constructor(private cmp: (a: T, b: T) => number) {}
  get size() {
    return this.items.length;
  }
  push(x: T) {
    const a = this.items;
    a.push(x);
    for (let i = a.length - 1; i > 0; ) {
      const parent = (i - 1) >> 1;
      if (this.cmp(a[i], a[parent]) >= 0) break;
      [a[i], a[parent]] = [a[parent], a[i]];
      i = parent;
    }
  }
  pop(): T | undefined {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (a.length && last !== undefined) {
      a[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && this.cmp(a[l], a[m]) < 0) m = l;
        if (r < a.length && this.cmp(a[r], a[m]) < 0) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}
