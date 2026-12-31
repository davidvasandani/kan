import assert from "node:assert/strict";
import test from "node:test";

import {
  edgeSpeed,
  insertionAt,
  placeCard,
  rollbackDrop,
  scrollOffset,
} from "../src/lib/card-drop.ts";

const lists = [["a", "b", "c"], ["d"], []].map((ids, i) => ({
  publicId: String(i),
  cards: ids.map((publicId, index) => ({ publicId, index })),
}));
const order = (board) => board.map((l) => l.cards.map((c) => c.publicId));
const move = (cardId, listPublicId, index) =>
  placeCard(lists, cardId, { listPublicId, index });

test("empty neighbour and return keep one copy and preserve the original", () => {
  const first = move("b", "2", 0);
  assert.deepEqual(first.data, { listPublicId: "2", index: 0 });
  assert.deepEqual(order(first.lists), [["a", "c"], ["d"], ["b"]]);
  const back = placeCard(first.lists, "b", { listPublicId: "0", index: 1 });
  assert.deepEqual(back.data, { listPublicId: "0", afterCardPublicId: "a" });
  assert.deepEqual(back.lists, lists);
  assert.deepEqual(order(lists), [["a", "b", "c"], ["d"], []]);
});

test("same-list moves anchor to the remaining neighbours", () => {
  const up = move("c", "0", 0);
  assert.equal(up.data.beforeCardPublicId, "a");
  assert.deepEqual(order(up.lists)[0], ["c", "a", "b"]);
  const down = move("a", "0", 2);
  assert.equal(down.data.afterCardPublicId, "c");
  assert.deepEqual(order(down.lists)[0], ["b", "c", "a"]);
  assert.deepEqual(
    down.lists[0].cards.map((c) => c.index),
    [0, 1, 2],
  );
});

test("unchanged, stale and out-of-bounds drops do nothing", () => {
  assert.equal(move("b", "0", 1), undefined);
  assert.equal(move("b", "gone", 0), undefined);
  assert.equal(move("gone", "1", 0), undefined);
  assert.equal(move("b", "0", 3), undefined);
});

test("variable row midpoints account for the lifted slot and recycled rows", () => {
  const rows = [
    { top: 10, bottom: 40 },
    { top: 48, bottom: 140 },
    { top: 148, bottom: 190 },
  ];
  const viewport = { top: 10, bottom: 190 };
  assert.equal(
    insertionAt(185, { top: 10, bottom: 140 }, 3, -1, (i) => rows[i]).index,
    2,
  );
  const at = (y) => insertionAt(y, viewport, 3, 1, (i) => rows[i]).index;
  assert.deepEqual([11, 27, 50, 130, 150, 180].map(at), [0, 1, 1, 1, 1, 2]);
  assert.equal(
    insertionAt(50, viewport, 100, -1, (i) => rows[i - 60]).index,
    61,
  );
  assert.equal(
    insertionAt(50, viewport, 4, -1, () => undefined),
    undefined,
  );
  assert.equal(insertionAt(50, viewport, 0, -1, () => undefined).index, 0);
});

test("edge speed is bounded and slows toward the interior", () => {
  assert.equal(edgeSpeed(0, 0, 300), -1);
  assert.equal(edgeSpeed(28, 0, 300), -0.5);
  assert.equal(edgeSpeed(150, 0, 300), 0);
  assert.equal(edgeSpeed(305, 0, 300), 1);
});

test("corners allow the other axis to scroll when one hits its limit", () => {
  assert.equal(scrollOffset(0, -8, 300), undefined);
  assert.equal(scrollOffset(300, 8, 300), undefined);
  assert.equal(scrollOffset(297, 8, 300), 300);
  assert.equal(scrollOffset(4, -8, 300), 0);
  assert.equal(scrollOffset(0, 10, -12), undefined);
});

test("a hole between mounted batches is not a drop target", () => {
  const viewport = { top: 100, bottom: 500 };
  const rows = {
    0: { top: -900, bottom: -860 },
    56: { top: 450, bottom: 490 },
  };
  assert.equal(
    insertionAt(260, viewport, 80, -1, (i) => rows[i]),
    undefined,
  );
  assert.equal(insertionAt(456, viewport, 80, -1, (i) => rows[i]).index, 56);
});

test("failed drops revert only placement and preserve newer edits", () => {
  const pending = move("b", "1", 1);
  const renamed = pending.lists.map((list) => ({ ...list, name: "Changed" }));
  const restored = rollbackDrop(renamed, pending);
  assert.deepEqual(order(restored), order(lists));
  assert.equal(restored[1].name, "Changed");
  const newer = placeCard(renamed, "b", { listPublicId: "2", index: 0 });
  assert.equal(rollbackDrop(newer.lists, pending), newer.lists);
  const reorder = move("b", "0", 0);
  assert.deepEqual(rollbackDrop(reorder.lists, reorder), lists);
});
