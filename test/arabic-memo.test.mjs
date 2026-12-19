import assert from "node:assert/strict";
import test from "node:test";
import arabicMemo from "../src/ipc/arabicMemo.js";

const { createMemo } = arabicMemo;

test("a value is computed once and then served from the cache", async () => {
  const memo = createMemo();
  let runs = 0;
  const load = () => memo.wrap("k", async () => (runs += 1));

  assert.equal(await load(), 1);
  assert.equal(await load(), 1);
  assert.equal(runs, 1);
});

test("two callers waiting on the same key share one run", async () => {
  const memo = createMemo();
  let runs = 0;
  const load = () =>
    memo.wrap("k", async () => {
      runs += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return runs;
    });

  const [a, b] = await Promise.all([load(), load()]);
  assert.equal(runs, 1);
  assert.deepEqual([a, b], [1, 1]);
});

test("an entry expires after its ttl", async () => {
  let clock = 1_000;
  const memo = createMemo({ ttl: 100, now: () => clock });
  let runs = 0;
  const load = () => memo.wrap("k", async () => (runs += 1));

  await load();
  clock += 99;
  await load();
  assert.equal(runs, 1);
  clock += 2;
  await load();
  assert.equal(runs, 2);
});

test("a rejected call caches nothing", async () => {
  const memo = createMemo();
  let runs = 0;
  const load = () =>
    memo.wrap("k", async () => {
      runs += 1;
      if (runs === 1) throw new Error("boom");
      return "ok";
    });

  await assert.rejects(load(), /boom/);
  assert.equal(await load(), "ok");
  assert.equal(runs, 2);
});

test("the cap drops the least recently used entry", async () => {
  const memo = createMemo({ max: 2 });
  await memo.wrap("a", async () => 1);
  await memo.wrap("b", async () => 2);
  await memo.wrap("a", async () => 1); // touch a
  await memo.wrap("c", async () => 3);

  assert.equal(memo.size, 2);
  assert.equal(memo.get("a"), 1);
  assert.equal(memo.get("b"), undefined);
  assert.equal(memo.get("c"), 3);
});

test("remove drops one entry", async () => {
  const memo = createMemo();
  await memo.wrap("k", async () => 1);
  memo.remove("k");
  assert.equal(memo.get("k"), undefined);
});

test("a null answer is cached; undefined is not stored", async () => {
  const memo = createMemo();
  let runs = 0;
  const load = () => memo.wrap("k", async () => (runs += 1) > 1 ? undefined : null);

  assert.equal(await load(), null);
  assert.equal(await load(), null);
  assert.equal(runs, 1);

  memo.set("u", undefined);
  assert.equal(memo.get("u"), undefined);
});
