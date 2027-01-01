import type { BoardDetailDtoOutput } from "@kan/api-client/hooks";

type List = BoardDetailDtoOutput["lists"][number];

// Each column owns half the gap on either side, including the board padding.
// Use content coordinates so shifting or recycling a cell can't change the hit.
export function listSlot(
  x: number,
  scrollLeft: number,
  stride: number,
  count: number,
) {
  const index = Math.floor((x + scrollLeft) / stride);
  if (index >= 0 && index < count) return index;
}

export function listMove(lists: List[], from: number, to: number) {
  const source = lists[from];
  if (!source || !lists[to] || from === to) return;

  const original = lists.map((list) => list.publicId);
  const ordered = [...original];
  ordered.splice(from, 1);
  ordered.splice(to, 0, source.publicId);
  return {
    publicId: source.publicId,
    data:
      to > 0
        ? { afterListPublicId: ordered[to - 1] }
        : { beforeListPublicId: ordered[1] },
    // Preserve fresh names and cards. A refresh or another edit may already
    // have replaced this placement, in which case leave its order alone.
    apply(current: List[], undo = false) {
      const expected = undo ? ordered : original;
      if (
        current.length !== expected.length ||
        current.some((list, i) => list.publicId !== expected[i])
      )
        return current;
      const moved = [...current];
      const [list] = moved.splice(undo ? to : from, 1);
      if (!list) return current;
      moved.splice(undo ? from : to, 0, list);
      return moved.map((item, index) =>
        item.index === index ? item : { ...item, index },
      );
    },
  };
}
