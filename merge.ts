/** Three-way order merge over a fixed set of unique item labels. No DOM or storage. */

export const MAX_ITEMS = 80;
export const sides = ["base", "left", "right"] as const;
export type Side = (typeof sides)[number];
export type Source = Side | "both";
export type Lists = Record<Side, string[]>;
export type Edge = { first: string; then: string; source: Source };
export type Decision = { key: string; order: string[] };
export type Session = { lists: Lists; decisions: Decision[] };

export interface Block {
  key: string;
  members: Lists;
  order: string[];
  cycle: Edge[];
  resolved: boolean;
  overridden: Edge[];
}

export interface Analysis {
  blocks: Block[];
  edges: Edge[];
  pending: number;
  // A preview is always available. The exportable order exists only after review.
  preview: string[];
  result: string[] | null;
}

const names = { base: "基准", left: "方案 A", right: "方案 B" };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function labels(input: unknown, group: string): string[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_ITEMS) {
    throw new Error(group + " 需要 1 到 " + MAX_ITEMS + " 个条目。");
  }
  const seen = new Set<string>();
  return input.map((value, i) => {
    if (typeof value !== "string") throw new Error(group + " 第 " + (i + 1) + " 行需要文本。");
    const label = value.trim().normalize("NFC");
    if (!label || [...label].length > 72 || /\p{Cc}|\p{Zl}|\p{Zp}/u.test(label)) {
      throw new Error(group + " 第 " + (i + 1) + " 行需要 1 到 72 个可显示字符。");
    }
    if (seen.has(label)) throw new Error(group + " 存在重复条目「" + label + "」。");
    seen.add(label);
    return label;
  });
}

function sameItems(actual: string[], expected: string[], group: string) {
  const target = new Set(expected);
  const seen = new Set(actual);
  const missing = expected.find((v) => !seen.has(v));
  const extra = actual.find((v) => !target.has(v));
  if (extra || missing || actual.length !== expected.length) {
    throw new Error(
      group +
        " 与基准条目不同。" +
        (missing ? " 缺少「" + missing + "」。" : "") +
        (extra ? " 多出「" + extra + "」。" : ""),
    );
  }
}

export function validate(input: unknown): Lists {
  if (!record(input)) throw new Error("需要包含 base、left、right 的 JSON 对象。");
  const base = labels(input.base, names.base);
  const left = labels(input.left, names.left);
  const right = labels(input.right, names.right);
  sameItems(left, base, names.left);
  sameItems(right, base, names.right);
  return { base, left, right };
}

const ranks = (list: string[]) => new Map(list.map((item, i) => [item, i]));

// Each unordered pair contributes exactly one directed edge. If either editor
// reversed the original pair we accept that change. If both did, they agree.
function pairwise({ base, left, right }: Lists): Edge[] {
  const a = ranks(left),
    b = ranks(right);
  const edges: Edge[] = [];
  for (let i = 0; i < base.length; i++) {
    for (let j = i + 1; j < base.length; j++) {
      const x = base[i],
        y = base[j];
      const flipA = a.get(x)! > a.get(y)!;
      const flipB = b.get(x)! > b.get(y)!;
      const source = flipA ? (flipB ? "both" : "left") : flipB ? "right" : "base";
      edges.push(flipA || flipB ? { first: y, then: x, source } : { first: x, then: y, source });
    }
  }
  return edges;
}

type Graph = Map<string, Map<string, Edge>>;

// Tarjan emits SCCs sink first. In a tournament, all edges between two SCCs
// point the same way, so reversing this list gives the unique block order.
function components(graph: Graph): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const active = new Set<string>();
  const groups: string[][] = [];
  function visit(v: string): void {
    const id = index.size;
    index.set(v, id);
    low.set(v, id);
    stack.push(v);
    active.add(v);
    for (const to of graph.get(v)!.keys()) {
      if (!index.has(to)) {
        visit(to);
        low.set(v, Math.min(low.get(v)!, low.get(to)!));
      } else if (active.has(to)) {
        low.set(v, Math.min(low.get(v)!, index.get(to)!));
      }
    }
    if (low.get(v) !== id) return;
    const group: string[] = [];
    let top: string;
    do {
      top = stack.pop()!;
      active.delete(top);
      group.push(top);
    } while (top !== v);
    groups.push(group);
  }
  for (const item of graph.keys()) if (!index.has(item)) visit(item);
  return groups.reverse();
}

// Every vertex of a non-trivial strongly connected tournament sits in a
// triangle. A fixed pivot is sufficient: find pivot -> x -> y -> pivot.
function witness(items: string[], graph: Graph): Edge[] {
  if (items.length === 1) return [];
  const pivot = items[0];
  for (const x of items) {
    const px = graph.get(pivot)!.get(x);
    if (!px) continue;
    for (const y of items) {
      const xy = graph.get(x)!.get(y),
        yp = graph.get(y)!.get(pivot);
      if (xy && yp) return [px, xy, yp];
    }
  }
  throw new Error("Internal invariant failed: cyclic component without a triangle.");
}

export function analyze(raw: Lists, decisions: Decision[] = []): Analysis {
  const lists = validate(raw);
  const edges = pairwise(lists);
  const graph: Graph = new Map(lists.base.map((v) => [v, new Map<string, Edge>()]));
  for (const edge of edges) graph.get(edge.first)!.set(edge.then, edge);

  if (!Array.isArray(decisions) || decisions.length > lists.base.length) {
    throw new Error("决议列表格式不正确。");
  }
  const chosen = new Map<string, string[]>();
  for (const item of decisions) {
    if (!record(item) || typeof item.key !== "string" || chosen.has(item.key)) {
      throw new Error("决议格式不正确或重复。");
    }
    chosen.set(item.key, labels(item.order, "决议"));
  }

  const blocks: Block[] = components(graph).map((group) => {
    const set = new Set(group);
    const filter = (v: string) => set.has(v);
    const members: Lists = {
      base: lists.base.filter(filter),
      left: lists.left.filter(filter),
      right: lists.right.filter(filter),
    };
    // Include all three local orders to prevent stale decisions after edits.
    const key = JSON.stringify(members);
    const cycle = witness(members.base, graph);
    const choice = chosen.get(key);
    if (choice) {
      if (!cycle.length) throw new Error("无需为自动合并的条目提交决议。");
      sameItems(choice, members.base, "决议");
      chosen.delete(key);
    }
    const order = choice ?? members.base;
    const overridden: Edge[] = [];
    if (choice) {
      for (let i = 0; i < order.length; i++) {
        for (let j = i + 1; j < order.length; j++) {
          const edge = graph.get(order[j])!.get(order[i]);
          if (edge) overridden.push(edge);
        }
      }
    }
    return { key, members, order, cycle, resolved: !cycle.length || !!choice, overridden };
  });
  if (chosen.size) throw new Error("有决议不属于当前输入，请重新裁决。");
  const pending = blocks.filter((block) => !block.resolved).length;
  const preview = blocks.flatMap((block) => block.order);
  return { blocks, edges, pending, preview, result: pending ? null : preview };
}

export function readSession(value: unknown): Session {
  if (!record(value)) throw new Error("请输入 JSON 对象。");
  const lists = validate(value.lists ?? value);
  const decisions = value.decisions === undefined ? [] : value.decisions;
  if (!Array.isArray(decisions)) throw new Error("决议必须是数组。");
  const { blocks } = analyze(lists, decisions);
  return {
    lists,
    decisions: blocks
      .filter((b) => b.cycle.length && b.resolved)
      .map((b) => ({ key: b.key, order: b.order.slice() })),
  };
}

export function move<T>(items: T[], from: number, to: number): T[] {
  if (![from, to].every((i) => Number.isInteger(i) && i >= 0 && i < items.length)) {
    throw new RangeError("move outside list");
  }
  const result = items.slice();
  const [item] = result.splice(from, 1);
  result.splice(to, 0, item);
  return result;
}

export function decide(state: Session, key: string, order: string[] | null): Session {
  const decisions = state.decisions.filter((item) => item.key !== key);
  if (order !== null) decisions.push({ key, order: order.slice() });
  return readSession({ lists: state.lists, decisions });
}

export function edit(state: Session, side: Side, from: number, to: number): Session {
  const lists = { ...state.lists, [side]: move(state.lists[side], from, to) };
  const keys = new Set(analyze(lists).blocks.map((b) => b.key));
  return { lists, decisions: state.decisions.filter((d) => keys.has(d.key)) };
}

export function receipt(session: Session) {
  const { blocks, result } = analyze(session.lists, session.decisions);
  if (!result) throw new Error("仍有未裁决的排序冲突。");
  return {
    format: "rankstitch/1",
    ...session,
    result,
    overridden: blocks.flatMap((b) => b.overridden),
  };
}
