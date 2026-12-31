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

export const CARD_GAP = 8;

export interface Drop {
  listPublicId: string;
  index: number;
}

// Rendering and hit testing must agree on both the gap and the shifts.
// A negative index means the card is in a different column.
export function columnLayout(
  listPublicId: string,
  lift: { origin: Drop; height: number } | null,
  destination: Drop | null,
) {
  return {
    source: lift?.origin.listPublicId === listPublicId ? lift.origin.index : -1,
    slot: destination?.listPublicId === listPublicId ? destination.index : -1,
    stride: lift ? lift.height + CARD_GAP : 0,
  };
}

type Layout = ReturnType<typeof columnLayout>;

// Remove the original slot first, then insert in remaining-card order.
export function rowOffset(index: number, { source, slot, stride }: Layout) {
  const removed = Number(source >= 0 && index > source);
  const inserted = Number(slot >= 0 && index - removed >= slot);
  return (inserted - removed) * stride;
}

export function insertionAt(
  fingerY: number,
  viewport: Bounds,
  count: number,
  layout: Layout,
  measure: (index: number) => Bounds | undefined,
) {
  const { source, slot, stride } = layout;
  const remaining = count - Number(source >= 0);
  if (!remaining) return 0;
  const y = Math.min(viewport.bottom, Math.max(viewport.top, fingerY));
  for (let i = 0; i < count; i++) {
    if (i === source) continue;
    const row = measure(i);
    if (!row || row.bottom <= row.top) continue;
    // Measure stationary wrappers, then hit-test where the animation ends.
    // Both neighbours accept the open slot. Larger holes between mounted
    // FlatList batches still have no reliable target.
    const index = i - Number(source >= 0 && i > source);
    const offset = rowOffset(i, layout);
    const top = row.top + offset;
    const bottom = row.bottom + offset;
    const after = slot === index + 1 ? stride : 0;
    const before = slot === index ? stride : 0;
    if (index < remaining - 1 && y > bottom + CARD_GAP + after) continue;
    if (index > 0 && y < top - CARD_GAP - before) return;
    return y < (top + bottom) / 2 ? index : index + 1;
  }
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
