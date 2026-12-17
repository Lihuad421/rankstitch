import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { analyze, decide, edit, move, readSession, receipt, validate, MAX_ITEMS } from "./dist/merge.js";

const letters = (base, left = base, right = base) => ({
  base: [...base],
  left: [...left],
  right: [...right],
});
const triangle = letters("abc", "bac", "acb");
const two = letters("abcdef", "bacedf", "acbdfe");
const cyclic = (report) => report.blocks.filter((b) => b.cycle.length);

test("single edit wins, agreement wins, unchanged input is stable", () => {
  for (const lists of [letters("abcd", "cdba"), letters("abcd", "cdba", "cdba"), letters("abcd")]) {
    assert.deepEqual(analyze(lists).result, lists.left);
  }
  assert.deepEqual(analyze(letters("abcdef", "bacdef", "abcdfe")).result, [..."bacdfe"]);
});

test("a triangle has three origins and gates the export", () => {
  const session = readSession(triangle);
  const report = analyze(session.lists);
  assert.equal(report.pending, 1);
  assert.equal(report.result, null);
  assert.throws(() => receipt(session));
  assert.deepEqual(cyclic(report)[0].cycle, [
    { first: "a", then: "c", source: "base" },
    { first: "c", then: "b", source: "right" },
    { first: "b", then: "a", source: "left" },
  ]);
});

test("a joint edit has its own attribution", () => {
  const report = analyze(letters("abc", "bac", "bac"));
  assert.equal(report.edges.find((e) => e.then === "a").source, "both");
});

test("different conflict groups can be resolved independently in either order", () => {
  const session = readSession(two);
  const [a, b] = cyclic(analyze(two));
  const one = decide(session, b.key, b.members.right);
  assert.equal(analyze(one.lists, one.decisions).pending, 1);
  const done = decide(one, a.key, a.members.left);
  const exported = receipt(done);
  assert.deepEqual(exported.result, [..."bacdfe"]);
  assert.equal(exported.overridden.length, 2);
  const reverse = decide(decide(session, a.key, a.members.left), b.key, b.members.right);
  assert.deepEqual(receipt(reverse), exported);
  assert.deepEqual(receipt(readSession(JSON.parse(JSON.stringify(exported)))), exported);
  assert.throws(() => receipt(decide(done, a.key, null)));
});

test("arbitrary manual order accounts for every discarded edge", () => {
  const b = cyclic(analyze(triangle))[0];
  const custom = decide(readSession(triangle), b.key, [..."bca"]);
  const output = receipt(custom);
  const dropped = analyze(triangle).edges.filter(
    (e) => output.result.indexOf(e.first) > output.result.indexOf(e.then),
  );
  assert.deepEqual(new Set(output.overridden), new Set(dropped));
  assert.deepEqual(output.result, [..."bca"]);
});

test("editing one group invalidates only relevant decisions", () => {
  const [a, b] = cyclic(analyze(two));
  const accepted = decide(decide(readSession(two), a.key, a.members.left), b.key, b.members.right);
  const changed = edit(accepted, "left", 0, 1);
  assert.deepEqual(changed.decisions, [{ key: b.key, order: b.members.right }]);
  assert.equal(accepted.decisions.length, 2);
  assert.throws(() => readSession({ ...changed, decisions: accepted.decisions }));
});

test("do not accept invalid orders or duplicate decisions", () => {
  const block = cyclic(analyze(triangle))[0];
  const session = readSession(triangle);
  for (const order of [["a"], ["x", "b", "c"], ["a", "a", "c"]]) {
    assert.throws(() => decide(session, block.key, order));
  }
  const decision = { key: block.key, order: [..."abc"] };
  assert.throws(() => analyze(triangle, [decision, decision]));
  assert.throws(() => readSession({ ...session, decisions: [null] }));
  assert.throws(() => readSession({ ...session, decisions: "none" }));
});

test("validate trim, canonical Unicode, unusual labels and limits", () => {
  const id = ["constructor", "__proto__", "<&>", "南", "é"];
  const restored = validate({
    base: id,
    left: [...id.slice(0, 4), "e\u0301"],
    right: [...id.slice(0, 4), " é "],
  });
  assert.deepEqual(analyze(restored).result, id);
  for (const lists of [
    null,
    [],
    letters(""),
    letters("aa"),
    letters("ab", "ac"),
    letters("ab", "a"),
    letters("ab", "ab", "abc"),
    letters("a\n"),
    { base: [null] },
    { base: ["a".repeat(73)] },
    { base: Array(MAX_ITEMS + 1).fill("x") },
  ]) {
    assert.throws(() => validate(lists));
  }
});

test("move is immutable and bounds checked", () => {
  const original = Object.freeze([1, 2, 3, 4]);
  assert.deepEqual(move(original, 1, 3), [1, 3, 4, 2]);
  assert.deepEqual(move(original, 3, 0), [4, 1, 2, 3]);
  for (const pos of [-1, 4, NaN, 1.5]) assert.throws(() => move(original, 0, pos));
});

function permutations(list) {
  if (!list.length) return [[]];
  return list.flatMap((v, i) => permutations(list.filter((_, j) => i !== j)).map((p) => [v, ...p]));
}

// Independent small-input oracle: enumerate all achievable inversion masks.
// A merged mask not found in this table cannot describe a total order.
function mask(input) {
  let bits = 0;
  for (let i = 0; i < input.length; i++) {
    for (let j = i + 1; j < input.length; j++) {
      if (input[i] > input[j]) bits |= 1 << (+input[i] * 5 + +input[j]);
    }
  }
  return bits;
}

test("all 14,400 pairs of five-item revisions agree with the inversion-mask oracle", () => {
  const base = [..."01234"];
  const options = permutations(base);
  const orders = new Map(options.map((list) => [mask(list), list]));
  assert.equal(orders.size, 120);
  let conflicts = 0;
  for (const [a, left] of orders) {
    for (const [b, right] of orders) {
      const report = analyze({ base, left, right });
      const expected = orders.get(a | b);
      assert.deepEqual(report.result, expected ?? null);
      assert.deepEqual(report.preview.slice().sort(), base);
      assert.equal(report.edges.length, 10);
      const index = new Map();
      for (const [rank, group] of report.blocks.entries()) {
        for (const item of group.order) index.set(item, rank);
        if (group.order.length > 1) {
          assert.equal(group.cycle.length, 3);
          for (const [i, edge] of group.cycle.entries()) {
            assert.ok(report.edges.includes(edge));
            assert.equal(edge.then, group.cycle[(i + 1) % 3].first);
          }
        }
      }
      for (const edge of report.edges) assert.ok(index.get(edge.first) <= index.get(edge.then));
      if (!expected) conflicts++;
    }
  }
  assert.ok(conflicts > 0);
});

test("maximum-size input and branch symmetry", () => {
  const base = Array.from({ length: MAX_ITEMS }, (_, i) => String(i));
  const left = move(base, 50, 5),
    right = move(base, 1, 21);
  const a = analyze({ base, left, right }),
    b = analyze({ base, left: right, right: left });
  assert.deepEqual(a.preview, b.preview);
  assert.equal(a.pending, b.pending);
  assert.equal(a.edges.length, 3160);
  assert.ok(a.blocks.some((block) => block.order.length > 3 && block.cycle.length === 3));
});

test("the distributable is self-contained", async () => {
  const page = await readFile("dist/index.html", "utf8");
  assert.doesNotMatch(page, /INLINE_APP|INLINE_STYLE|<script[^>]+src=|<link[^>]+href=/);
  assert.match(page, /default-src 'none'/);
  assert.match(page, /RankStitch/);
});
