import type { BoardDetailDtoOutput } from "@kan/api-client/hooks";

type List = BoardDetailDtoOutput["lists"][number];

export function edgeSpeed(point: number, start: number, end: number) {
  const band = Math.min(56, (end - start) / 3);
  if (band <= 0) return 0;
  const near = Math.max(0, 1 - (point - start) / band);
  const far = Math.max(0, 1 - (end - point) / band);
  return Math.max(-1, Math.min(1, far - near));
}

// A clamped horizontal scroll must not block vertical scrolling in a corner.
export function scrollOffset(current: number, delta: number, limit: number) {
  if (delta < 0 && current > 0) return Math.max(0, current + delta);
  if (delta > 0 && current < limit) return Math.min(limit, current + delta);
}

interface Bounds {
  top: number;
  bottom: number;
}

// Keep the original slot in the layout during the drag. A rendered row's
// index still counts offscreen cards, even when FlatList has recycled them.
export function insertionAt(
  fingerY: number,
  viewport: Bounds,
  count: number,
  sourceIndex: number,
  measure: (index: number) => Bounds | undefined,
) {
  if (!count) return { index: 0, line: viewport.top };
  // FlatList pre-renders cards beyond the visible insertion marker.
  const y = Math.min(viewport.bottom, Math.max(viewport.top, fingerY));
  for (let i = 0; i < count; i++) {
    const row = measure(i);
    if (!row || row.bottom <= row.top) continue;
    // The initial batch can stay mounted far above the rendered window.
    // A gap larger than the inter-card spacing has no reliable target.
    if (i < count - 1 && y > row.bottom + 8) continue;
    if (i > 0 && y < row.top - 8) return;
    const index = i - (sourceIndex >= 0 && i > sourceIndex ? 1 : 0);
    if (y < (row.top + row.bottom) / 2) return { index, line: row.top - 4 };
    return { index: index + Number(i !== sourceIndex), line: row.bottom + 4 };
  }
}

export interface Drop {
  listPublicId: string;
  index: number;
}

export function placeCard(lists: List[], cardId: string, drop: Drop) {
  const from = lists.find((list) =>
    list.cards.some((c) => c.publicId === cardId),
  );
  const to = lists.find((list) => list.publicId === drop.listPublicId);
  if (!from || !to) return;
  const oldIndex = from.cards.findIndex((c) => c.publicId === cardId);
  const card = from.cards[oldIndex];
  const { index } = drop;
  if (!card || (from === to && index === oldIndex)) return;

  const remaining = from.cards.filter((c) => c !== card);
  const cards = from === to ? remaining : [...to.cards];
  if (index < 0 || index > cards.length) return;
  const after = cards[index - 1];
  const before = cards[index];
  cards.splice(index, 0, card);
  return {
    cardId,
    drop: { listPublicId: to.publicId, index },
    undo: { listPublicId: from.publicId, index: oldIndex },
    data: {
      listPublicId: to.publicId,
      ...(after
        ? { afterCardPublicId: after.publicId }
        : before
          ? { beforeCardPublicId: before.publicId }
          : { index: 0 }),
    },
    lists: lists.map((list) => {
      if (list !== from && list !== to) return list;
      return {
        ...list,
        cards: (list === to ? cards : remaining).map((item, index) =>
          item.index === index ? item : { ...item, index },
        ),
      };
    }),
  };
}

// Revert only our placement. Keep intervening renames, new cards and any
// newer server placement that has already replaced the optimistic one.
export function rollbackDrop(
  lists: List[],
  move: NonNullable<ReturnType<typeof placeCard>>,
) {
  const target = lists.find((list) => list.publicId === move.drop.listPublicId);
  if (target?.cards[move.drop.index]?.publicId !== move.cardId) return lists;
  return placeCard(lists, move.cardId, move.undo)?.lists ?? lists;
}
