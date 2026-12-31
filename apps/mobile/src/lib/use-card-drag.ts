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

import {
  edgeSpeed,
  insertionAt,
  placeCard,
  rollbackDrop,
  scrollOffset,
} from "./card-drop";
import { cardMutationOptions } from "./card-edits";

type List = BoardDetailDtoOutput["lists"][number];
type Card = List["cards"][number];
interface Point {
  x: number;
  y: number;
}
interface Lift extends Point {
  card: Card;
  lists: List[];
  left: number;
  top: number;
  width: number;
}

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

export function useCardDrag(
  boardId: string,
  lists: List[] | undefined,
  canEdit: boolean,
  columnStride: number,
) {
  const move = useMoveCard(boardId);
  const enabled = Platform.OS === "ios" && canEdit && !move.isPending;
  const scroller = useRef<FlatList<List>>(null);
  const columns = useRef(new Map<string, FlatList<Card>>());
  const containers = useRef(new Map<string, ComponentRef<typeof View>>());
  const rows = useRef(new Map<string, ComponentRef<typeof View>>());
  const suppressPress = useRef<string | null>(null);
  const active = useRef<Lift | null>(null);
  const [lift, setLift] = useState<Lift | null>(null);
  const pointer = useSharedValue({ x: 0, y: 0, moved: false });
  const scale = useSharedValue(1);
  const cue = useSharedValue({ left: 0, top: 0, width: 0 });

  function cardAt(x: number, y: number): Lift | undefined {
    const board = scroller.current
      ?.getNativeScrollRef()
      ?.getBoundingClientRect();
    if (!board || !lists || !enabled) return;
    for (const list of lists) {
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
      for (const card of list.cards) {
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
        };
      }
    }
  }

  function checkTouch(tag: number, x: number, y: number) {
    // Release text selection and scrolling before the hold timer fires.
    if (!cardAt(x, y)) GestureStateManager.fail(tag);
  }

  function start(x: number, y: number) {
    const source = cardAt(x, y);
    if (!source) return;
    suppressPress.current = source.card.publicId;
    active.current = source;
    setLift(source);
  }

  // Measure in window coordinates so nested scroll offsets and automatic iOS
  // header insets are already accounted for. Never move rows during hover.
  const target = useCallback(
    (source: Lift, { x, y }: Point, step: number) => {
      const horizontal = scroller.current?.getNativeScrollRef();
      if (!horizontal || source.lists !== lists || !enabled) return;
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
        const hit = insertionAt(
          y,
          body,
          list.cards.length,
          list.cards.findIndex((c) => c.publicId === source.card.publicId),
          (i) => {
            const card = list.cards[i];
            return (
              card && rows.current.get(card.publicId)?.getBoundingClientRect()
            );
          },
        );
        if (!hit) return;
        return {
          listPublicId: list.publicId,
          index: hit.index,
          line: {
            left: body.left - board.left,
            top:
              Math.min(body.bottom, Math.max(body.top, hit.line)) - board.top,
            width: source.width,
          },
        };
      }
    },
    [enabled, lists, columnStride],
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
      cue.set(hit ? hit.line : { left: 0, top: 0, width: 0 });
      last = now;
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [lift, pointer, cue, target]);

  function finish(x: number, y: number, canceled: boolean, moved: boolean) {
    const source = active.current;
    active.current = null;
    // iOS can deliver the original Pressable's release after the pan ends.
    requestAnimationFrame(() => {
      if (!active.current) suppressPress.current = null;
    });
    setLift(null);
    cue.set({ left: 0, top: 0, width: 0 });
    if (!source || canceled || !moved) return;
    const drop = target(source, { x, y }, 0);
    const change = drop && placeCard(source.lists, source.card.publicId, drop);
    if (!drop || !change) return;
    move.mutate(change);
    const view = scroller.current?.getNativeScrollRef();
    if (
      view &&
      (drop.line.left < 0 || drop.line.left + source.width > view.clientWidth)
    ) {
      const index = source.lists.findIndex(
        (list) => list.publicId === drop.listPublicId,
      );
      view.scrollTo({
        x: Math.min(index * columnStride, view.scrollWidth - view.clientWidth),
        animated: true,
      });
    }
  }

  // The recognizer outlives virtualized source cells. The floating card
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
  const cueStyle = useAnimatedStyle(() => cue.get());

  return {
    scroller,
    saving: move.isPending,
    gesture,
    lift,
    previewStyle,
    cueStyle,
    wasDrag: (id: string) => suppressPress.current === id,
    registerList(id: string, list: FlatList<Card> | null) {
      if (list) columns.current.set(id, list);
      else columns.current.delete(id);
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
