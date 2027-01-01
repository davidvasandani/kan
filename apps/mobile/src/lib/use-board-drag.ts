import type { ComponentRef } from "react";
import type { FlatList, View } from "react-native";
import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Platform } from "react-native";
import {
  GestureStateManager,
  usePanGesture,
} from "react-native-gesture-handler";
import {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import type {
  BoardDetailDtoOutput,
  getBoardResponseSuccess,
} from "@kan/api-client/hooks";
import { getGetBoardQueryKey, updateCard } from "@kan/api-client/hooks";

import type { Drop } from "./card-drop";
import {
  columnLayout,
  edgeSpeed,
  insertionAt,
  placeCard,
  rollbackDrop,
  scrollOffset,
} from "./card-drop";
import { cardMutationOptions } from "./card-edits";
import { listMove, listSlot } from "./list-drop";

type List = BoardDetailDtoOutput["lists"][number];
type Card = List["cards"][number];
interface Point {
  x: number;
  y: number;
}
type Lift = Point &
  (
    | { card: Card }
    | { list: List; bodyHeight: number; visible: { card: Card; top: number }[] }
  ) & {
    lists: List[];
    left: number;
    top: number;
    width: number;
    height: number;
    origin: Drop;
  };

function useMoveCard(boardId: string) {
  const client = useQueryClient();
  const queryKey = getGetBoardQueryKey(boardId);
  const mutationKey = ["move-card", boardId];
  const isPending = useIsMutating({ mutationKey }) > 0;

  function mutate(move: NonNullable<ReturnType<typeof placeCard>>) {
    // The card ID (and hence the mutation scope) is fixed at drop time.
    const edit = cardMutationOptions(client, move.cardId, boardId);
    const key = getGetBoardQueryKey(boardId, { cardView: "summary" });
    const applyPlacement = async () => {
      await client.cancelQueries({ queryKey });
      client.setQueryData<getBoardResponseSuccess>(key, (old) => {
        if (!old) return old;
        const change = placeCard(old.data.lists, move.cardId, move.drop);
        return change
          ? { ...old, data: { ...old.data, lists: change.lists } }
          : old;
      });
    };
    const mutation = client.getMutationCache().build(client, {
      ...edit,
      mutationKey,
      mutationFn: () => updateCard(move.cardId, move.data),
      onMutate: () => {
        edit.onMutate();
        return applyPlacement();
      },
      // A pull-to-refresh during the request can restore the old list.
      onSuccess: applyPlacement,
      onError: () => {
        client.setQueryData<getBoardResponseSuccess>(
          key,
          (old) =>
            old && {
              ...old,
              data: { ...old.data, lists: rollbackDrop(old.data.lists, move) },
            },
        );
      },
    });
    void mutation
      .execute(undefined)
      .catch((error: Error) =>
        Alert.alert("Couldn't move the card", error.message),
      );
  }
  return { isPending, mutate };
}

export function useBoardDrag(
  boardId: string,
  lists: List[] | undefined,
  canEditCards: boolean,
  canEditLists: boolean,
  moveList: {
    isPending: boolean;
    mutate: (change: NonNullable<ReturnType<typeof listMove>>) => void;
  },
  columnStride: number,
) {
  const move = useMoveCard(boardId);
  const saving = move.isPending || moveList.isPending;
  const canMoveLists = canEditLists && (lists?.length ?? 0) > 1;
  const enabled =
    Platform.OS === "ios" && (canEditCards || canMoveLists) && !saving;
  const handles = useRef(new Map<string, ComponentRef<typeof View>>());
  const scroller = useRef<FlatList<List>>(null);
  const columns = useRef(new Map<string, FlatList<Card>>());
  const containers = useRef(new Map<string, ComponentRef<typeof View>>());
  const rows = useRef(new Map<string, ComponentRef<typeof View>>());
  const suppressPress = useRef<string | null>(null);
  const active = useRef<Lift | null>(null);
  const [lift, setLift] = useState<Lift | null>(null);
  const pointer = useSharedValue({ x: 0, y: 0, moved: false });
  const scale = useSharedValue(1);
  const currentSlot = useRef<Drop | null>(null);
  const [slot, setSlot] = useState<Drop | null>(null);

  function preview(next: Drop | null) {
    const previous = currentSlot.current;
    if (
      previous?.listPublicId === next?.listPublicId &&
      previous?.index === next?.index
    )
      return;
    currentSlot.current = next;
    setSlot(next);
  }

  function sourceAt(x: number, y: number, capture = false): Lift | undefined {
    const board = scroller.current
      ?.getNativeScrollRef()
      ?.getBoundingClientRect();
    if (!board || !lists || !enabled) return;
    for (const [index, list] of lists.entries()) {
      const handle =
        canMoveLists &&
        handles.current.get(list.publicId)?.getBoundingClientRect();
      if (
        handle &&
        x >= handle.left &&
        x <= handle.right &&
        y >= handle.top &&
        y <= handle.bottom
      ) {
        const rect = containers.current
          .get(list.publicId)
          ?.getBoundingClientRect();
        const body = columns.current
          .get(list.publicId)
          ?.getNativeScrollRef()
          ?.getBoundingClientRect();
        if (!rect || !body) return;
        // A new FlatList has no measurements for a deep scroll position.
        // Freeze the visible rows at lift time, including partial rows.
        const visible: { card: Card; top: number }[] = [];
        if (capture) {
          for (const card of list.cards) {
            const row = rows.current
              .get(card.publicId)
              ?.getBoundingClientRect();
            if (row && row.bottom > body.top && row.top < body.bottom)
              visible.push({ card, top: row.top - body.top });
          }
        }
        return {
          list,
          lists,
          x,
          y,
          left: rect.left - board.left,
          top: rect.top - board.top,
          width: rect.width,
          height: rect.height,
          bodyHeight: body.height,
          visible,
          origin: { listPublicId: list.publicId, index },
        };
      }
      if (!canEditCards) continue;
      const body = columns.current
        .get(list.publicId)
        ?.getNativeScrollRef()
        ?.getBoundingClientRect();
      if (
        !body ||
        x < body.left ||
        x > body.right ||
        y < body.top ||
        y > body.bottom
      )
        continue;
      for (const [index, card] of list.cards.entries()) {
        const rect = rows.current.get(card.publicId)?.getBoundingClientRect();
        if (
          !rect ||
          x < rect.left ||
          x > rect.right ||
          y < rect.top ||
          y > rect.bottom
        )
          continue;
        return {
          card,
          lists,
          x,
          y,
          left: rect.left - board.left,
          top: rect.top - board.top,
          width: rect.width,
          height: rect.height,
          origin: { listPublicId: list.publicId, index },
        };
      }
    }
  }

  function checkTouch(tag: number, x: number, y: number) {
    // Release text selection and scrolling before the hold timer fires.
    if (!sourceAt(x, y)) GestureStateManager.fail(tag);
  }

  function start(x: number, y: number) {
    const source = sourceAt(x, y, true);
    if (!source) return;
    if ("card" in source) suppressPress.current = source.card.publicId;
    active.current = source;
    preview(source.origin);
    setLift(source);
  }

  // Measure in window coordinates so nested scroll offsets and automatic iOS
  // header insets are already accounted for.
  const target = useCallback(
    (source: Lift, { x, y }: Point, step: number) => {
      const horizontal = scroller.current?.getNativeScrollRef();
      if (!horizontal || source.lists !== lists || !enabled) return;
      if ("list" in source ? !canMoveLists : !canEditCards) return;
      const board = horizontal.getBoundingClientRect();
      if (
        x < board.left ||
        x > board.right ||
        y < board.top ||
        y > board.bottom
      )
        return;
      // Stop with the last list visible, before the add-list footer.
      const offsetX = scrollOffset(
        horizontal.scrollLeft,
        edgeSpeed(x, board.left, board.right) * step,
        lists.length * columnStride - board.width,
      );
      if (offsetX !== undefined) {
        horizontal.scrollTo({ x: offsetX, animated: false });
      }
      if ("list" in source) {
        const index = listSlot(
          x - board.left,
          horizontal.scrollLeft,
          columnStride,
          lists.length,
        );
        if (index === undefined) return;
        return {
          listPublicId: source.list.publicId,
          index,
          left:
            index * columnStride +
            (columnStride - source.width) / 2 -
            horizontal.scrollLeft,
        };
      }
      for (const list of lists) {
        const column = columns.current.get(list.publicId);
        const vertical = column?.getNativeScrollRef();
        if (!vertical) continue;
        const body = vertical.getBoundingClientRect();
        if (x < body.left || x > body.right || y < body.top) continue;
        const bounds = containers.current
          .get(list.publicId)
          ?.getBoundingClientRect();
        if (!bounds || y > bounds.bottom) continue;
        if (offsetX === undefined) {
          const offset = scrollOffset(
            vertical.scrollTop,
            edgeSpeed(y, body.top, body.bottom) * step,
            vertical.scrollHeight - body.height,
          );
          if (offset !== undefined)
            column?.scrollToOffset({ offset, animated: false });
        }
        const index = insertionAt(
          y,
          body,
          list.cards.length,
          columnLayout(list.publicId, source, currentSlot.current),
          (i) => {
            const card = list.cards[i];
            return (
              card && rows.current.get(card.publicId)?.getBoundingClientRect()
            );
          },
        );
        if (index === undefined) return;
        return {
          listPublicId: list.publicId,
          index,
          left: body.left - board.left,
        };
      }
    },
    [enabled, lists, columnStride, canMoveLists, canEditCards],
  );

  useEffect(() => {
    if (!lift) return;
    let frame: number;
    let last = performance.now();
    function tick(now: number) {
      const source = active.current;
      if (!source) return;
      const point = pointer.get();
      const hit =
        point.moved && target(source, point, Math.min(32, now - last) * 0.55);
      preview(hit || source.origin);
      last = now;
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [lift, pointer, target]);

  function finish(x: number, y: number, canceled: boolean, moved: boolean) {
    const source = active.current;
    active.current = null;
    // iOS can deliver the original Pressable's release after the pan ends.
    requestAnimationFrame(() => {
      if (!active.current) suppressPress.current = null;
    });
    const drop = source && !canceled && moved && target(source, { x, y }, 0);
    preview(null);
    setLift(null);
    if (!source || !drop) return;
    if ("list" in source) {
      const change = listMove(source.lists, source.origin.index, drop.index);
      if (!change) return;
      moveList.mutate(change);
    } else {
      const change = placeCard(source.lists, source.card.publicId, drop);
      if (!change) return;
      move.mutate(change);
    }
    const view = scroller.current?.getNativeScrollRef();
    if (
      view &&
      (drop.left < 0 || drop.left + source.width > view.clientWidth)
    ) {
      const index =
        "list" in source
          ? drop.index
          : source.lists.findIndex(
              (list) => list.publicId === drop.listPublicId,
            );
      view.scrollTo({
        x: Math.min(index * columnStride, view.scrollWidth - view.clientWidth),
        animated: true,
      });
    }
  }

  // The recognizer outlives virtualized source cells. The floating preview
  // tracks the finger on the UI thread without a React render per update.
  const gesture = usePanGesture({
    enabled,
    activateAfterLongPress: 300,
    maxPointers: 1,
    onBegin: ({ handlerTag, absoluteX, absoluteY }) => {
      "worklet";
      scheduleOnRN(checkTouch, handlerTag, absoluteX, absoluteY);
    },
    onActivate: ({ absoluteX, absoluteY }) => {
      "worklet";
      pointer.set({ x: absoluteX, y: absoluteY, moved: false });
      scale.set(1);
      scale.set(withTiming(1.04, { duration: 150 }));
      scheduleOnRN(start, absoluteX, absoluteY);
    },
    onUpdate: ({ absoluteX, absoluteY, translationX, translationY }) => {
      "worklet";
      // After edge scrolling, returning to the starting point can be a valid drop.
      pointer.set({
        x: absoluteX,
        y: absoluteY,
        moved:
          pointer.get().moved || Math.hypot(translationX, translationY) > 6,
      });
    },
    onDeactivate: ({ absoluteX, absoluteY, canceled }) => {
      "worklet";
      scheduleOnRN(finish, absoluteX, absoluteY, canceled, pointer.get().moved);
    },
  });
  const originX = lift?.x ?? 0;
  const originY = lift?.y ?? 0;
  const previewStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: pointer.get().x - originX },
      { translateY: pointer.get().y - originY },
      { scale: scale.get() },
      { rotate: `${(scale.get() - 1) * 50}deg` },
    ],
  }));

  return {
    scroller,
    saving,
    gesture,
    lift,
    cardLift: lift && "card" in lift ? lift : null,
    listLift: lift && "list" in lift ? lift : null,
    previewStyle,
    slot,
    wasDrag: (id: string) => suppressPress.current === id,
    registerList(id: string, list: FlatList<Card> | null) {
      if (list) columns.current.set(id, list);
      else columns.current.delete(id);
    },
    registerHandle(id: string, node: ComponentRef<typeof View> | null) {
      if (node) handles.current.set(id, node);
      else handles.current.delete(id);
    },
    registerContainer(id: string, node: ComponentRef<typeof View> | null) {
      if (node) containers.current.set(id, node);
      else containers.current.delete(id);
    },
    registerCard(id: string, row: ComponentRef<typeof View> | null) {
      if (row) rows.current.set(id, row);
      else rows.current.delete(id);
    },
  };
}
