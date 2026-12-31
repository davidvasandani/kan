import assert from "node:assert/strict";
import test from "node:test";

import {
  CARD_GAP,
  columnLayout,
  edgeSpeed,
  insertionAt,
  placeCard,
  rollbackDrop,
  rowOffset,
  scrollOffset,
} from "../src/lib/card-drop.ts";

const lists = [["a", "b", "c"], ["d"], []].map((ids, i) => ({
  publicId: String(i),
  cards: ids.map((publicId, index) => ({ publicId, index })),
}));
const noGap = columnLayout("1", null, null);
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
    insertionAt(185, { top: 10, bottom: 140 }, 3, noGap, (i) => rows[i]),
    2,
  );
  const at = (y) =>
    insertionAt(
      y,
      viewport,
      3,
      { source: 1, slot: 1, stride: 100 },
      (i) => rows[i],
    );
  assert.deepEqual([11, 27, 50, 130, 150, 180].map(at), [0, 1, 1, 1, 1, 2]);
  assert.equal(
    insertionAt(50, viewport, 100, noGap, (i) => rows[i - 60]),
    61,
  );
  assert.equal(
    insertionAt(50, viewport, 4, noGap, () => undefined),
    undefined,
  );
  assert.equal(
    insertionAt(50, viewport, 0, noGap, () => undefined),
    0,
  );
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
    insertionAt(260, viewport, 80, noGap, (i) => rows[i]),
    undefined,
  );
  assert.equal(
    insertionAt(456, viewport, 80, noGap, (i) => rows[i]),
    56,
  );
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

function boundsFor(cards) {
  const heights = { a: 40, b: 83, c: 31, d: 54 };
  let y = 10;
  return cards.map(({ publicId }) => {
    const top = y;
    const bottom = top + heights[publicId];
    y = bottom + CARD_GAP;
    return { top, bottom };
  });
}

function checkPreview(id, destination) {
  const source = lists[0];
  const index = source.cards.findIndex((card) => card.publicId === id);
  const row = boundsFor(source.cards)[index];
  const lift = {
    origin: { listPublicId: source.publicId, index },
    height: row.bottom - row.top,
  };
  const placed = placeCard(lists, id, destination)?.lists ?? lists;
  for (const [column, list] of lists.entries()) {
    const layout = columnLayout(list.publicId, lift, destination);
    const rows = boundsFor(list.cards);
    const expected = boundsFor(placed[column].cards);
    for (const [i, card] of placed[column].cards.entries()) {
      if (card.publicId === id) {
        for (const y of [expected[i].top, expected[i].bottom]) {
          const hit = insertionAt(
            y,
            { top: 0, bottom: 500 },
            rows.length,
            layout,
            (j) => rows[j],
          );
          assert.equal(hit, destination.index);
        }
      } else {
        const j = list.cards.findIndex((c) => c.publicId === card.publicId);
        assert.equal(rows[j].top + rowOffset(j, layout), expected[i].top);
      }
    }
  }
}

test("every preview matches the saved order and accepts both edges of the gap", () => {
  for (const card of lists[0].cards) {
    for (const target of lists) {
      const count = target.cards.length - Number(target === lists[0]);
      for (let index = 0; index <= count; index++) {
        checkPreview(card.publicId, { listPublicId: target.publicId, index });
      }
    }
  }
});

test("drag last to first, hold still, then reverse through the projected rows", () => {
  const rows = [0, 48, 96].map((top) => ({ top, bottom: top + 40 }));
  let slot = 2;
  const drag = (y) => {
    slot = insertionAt(
      y,
      { top: 0, bottom: 136 },
      3,
      { source: 2, slot, stride: 48 },
      (i) => rows[i],
    );
    return slot;
  };
  assert.deepEqual(
    [110, 60, 15, 15, 38, 75, 125].map(drag),
    [2, 1, 0, 0, 0, 1, 2],
  );
});
