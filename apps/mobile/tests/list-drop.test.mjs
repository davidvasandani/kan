import assert from "node:assert/strict";
import test from "node:test";

import { rowOffset } from "../src/lib/card-drop.ts";
import { listMove, listSlot } from "../src/lib/list-drop.ts";

const lists = ["A", "B", "C", "D"].map((publicId, index) => ({
  publicId,
  index,
  cards: index ? [{ publicId: String(index) }] : [],
}));
const stride = 308;

test("the opening, API neighbour and final order agree for every list move", () => {
  for (const [source, list] of lists.entries()) {
    for (const [slot] of lists.entries()) {
      const move = listMove(lists, source, slot);
      if (source === slot) {
        assert.equal(move, undefined);
        continue;
      }
      const result = move.apply(lists);
      assert.deepEqual(result[slot], { ...list, index: slot });
      for (const [i, other] of lists.entries()) {
        if (i === source) continue;
        const offset = rowOffset(i, { source, slot, stride });
        const index = i + offset / stride;
        assert.deepEqual(result[index], { ...other, index });
      }
      assert.deepEqual(
        move.data,
        slot
          ? { afterListPublicId: result[slot - 1].publicId }
          : { beforeListPublicId: result[1].publicId },
      );
      assert.deepEqual(move.apply(result, true), lists);
    }
  }
});

test("fixed slots follow edge scrolling, reversal and exclude the new list", () => {
  const hit = (x, scroll) => listSlot(x, scroll, stride, lists.length);
  assert.equal(hit(307, 0), 0);
  assert.equal(hit(308, 0), 1);
  assert.equal(hit(370, 4 * stride - 390), 3);
  assert.equal(hit(20, 2 * stride), 2);
  assert.equal(hit(20, 0), 0);
  assert.equal(hit(308, 3 * stride), undefined);
  assert.equal(hit(0, -5), undefined);
  assert.equal(listMove(lists, 1, 4), undefined);
  assert.equal(listMove(lists, -1, 1), undefined);
});

test("reconciliation preserves fresh content and skips stale placements", () => {
  const move = listMove(lists, 0, 3);
  const next = move.apply(lists);
  const edited = { ...next[3], name: "Edited", cards: [{ publicId: "new" }] };
  const refreshed = [...next.slice(0, 3), edited];
  assert.deepEqual(move.apply(refreshed, true)[0], { ...edited, index: 0 });
  assert.equal(move.apply(next), next);
  assert.equal(move.apply(lists, true), lists);
  const deleted = next.slice(1);
  assert.equal(move.apply(deleted, true), deleted);
  const reordered = next.toReversed();
  assert.equal(move.apply(reordered, true), reordered);
});
