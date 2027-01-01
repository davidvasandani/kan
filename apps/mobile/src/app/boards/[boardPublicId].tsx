import type { ComponentRef } from "react";
import { Button as SwiftButton } from "@expo/ui/swift-ui";
import Feather from "@expo/vector-icons/Feather";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { isBefore, startOfDay } from "date-fns";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useState } from "react";
import {
  Alert,
  FlatList,
  Keyboard,
  Platform,
  Pressable,
  RefreshControl,
  Share,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type {
  BoardDetailDtoOutput,
  getBoardResponseSuccess,
} from "@kan/api-client/hooks";
import {
  createList,
  deleteList,
  getGetBoardQueryKey,
  updateList,
  useGetBoard,
  useGetMyPermissions,
} from "@kan/api-client/hooks";

import type { listMove } from "~/lib/list-drop";
import { CARD_GAP, columnLayout, rowOffset } from "~/lib/card-drop";
import { NativeMenu } from "~/lib/native-menu";
import { useSession } from "~/lib/session";
import {
  Avatar,
  ChecklistProgress,
  formatDate,
  InlineInput,
  LabelDot,
  usePullToRefresh,
  useTheme,
} from "~/lib/ui";
import { useBoardDrag } from "~/lib/use-board-drag";
import { useCurrentWorkspace } from "~/lib/workspace";

type Board = BoardDetailDtoOutput;
type List = Board["lists"][number];
type Card = List["cards"][number];

// Matches the web board on small screens: 18rem lists, 20px apart.
const COLUMN_WIDTH = 288;
const GAP = 20;
const EDGE = 10;
// The native stack extends content under its opaque header starting in iOS 26.
const UNDER_HEADER =
  Platform.OS === "ios" && Number.parseInt(Platform.Version, 10) >= 26;

export default function BoardScreen() {
  const { boardPublicId, name } = useLocalSearchParams<{
    boardPublicId: string;
    name?: string;
  }>();
  const { colors, styles } = useTheme();
  const { server } = useSession();
  // A horizontal list doesn't bound its children's height, so cap each list
  // to the visible area or its later cards are unreachable.
  const headerHeight = useHeaderHeight();
  const columnHeight =
    useWindowDimensions().height -
    headerHeight -
    useSafeAreaInsets().bottom -
    EDGE * 2;
  const { data, error, isPending, refetch } = useGetBoard(boardPublicId, {
    cardView: "summary",
  });
  const board = data?.data;
  const workspacePublicId = board?.workspace.publicId ?? "";
  const permissions =
    useGetMyPermissions(workspacePublicId, {
      query: { enabled: !!workspacePublicId },
    }).data?.data.permissions ?? [];
  const pull = usePullToRefresh(refetch);
  const lists = useListEdits(boardPublicId);
  const canAddList = permissions.includes("list:create");
  const drag = useBoardDrag(
    boardPublicId,
    board?.lists,
    permissions.includes("card:edit"),
    permissions.includes("list:edit"),
    lists.move,
    COLUMN_WIDTH + GAP,
  );
  const { scroller, lift } = drag;
  const canEditBoard = permissions.includes("board:edit");
  const workspaceSlug = useCurrentWorkspace().workspaces.find(
    (w) => w.publicId === workspacePublicId,
  )?.slug;
  const share = () => {
    // Public boards open without signing in at their slug URL.
    const url =
      board?.visibility === "public" && workspaceSlug
        ? `${server}/${workspaceSlug}/${board.slug}`
        : `${server}/boards/${boardPublicId}`;
    void Share.share(Platform.OS === "ios" ? { url } : { message: url });
  };
  const openSettings = () =>
    router.push({
      pathname: "/boards/[boardPublicId]/settings",
      params: { boardPublicId },
    });

  const content = (
    <FlatList
      ref={scroller}
      horizontal
      scrollEnabled={!lift}
      // Horizontal scroll commands reset the automatic top inset on iOS.
      contentInsetAdjustmentBehavior={
        Platform.OS === "ios" ? "never" : "automatic"
      }
      style={styles.list}
      contentContainerStyle={{
        padding: EDGE,
        paddingTop: EDGE + (UNDER_HEADER ? headerHeight : 0),
        gap: GAP,
        alignItems: "flex-start",
      }}
      showsHorizontalScrollIndicator={false}
      snapToInterval={COLUMN_WIDTH + GAP}
      decelerationRate="fast"
      data={board?.lists ?? []}
      keyExtractor={(list) => list.publicId}
      ListEmptyComponent={
        isPending || error || !canAddList ? (
          <Text style={styles.empty}>
            {error ? error.message : isPending ? "Loading…" : "No lists"}
          </Text>
        ) : undefined
      }
      ListFooterComponent={
        board && canAddList ? (
          <NewList
            width={COLUMN_WIDTH}
            // Keeps the field in view as each new list pushes it along.
            onAdd={(name) =>
              lists.add.mutate(name, {
                onSettled: () =>
                  requestAnimationFrame(() => scroller.current?.scrollToEnd()),
              })
            }
          />
        ) : undefined
      }
      renderItem={({ item: list, index }) =>
        board ? (
          <Column
            index={index}
            list={list}
            board={board}
            height={columnHeight}
            permissions={permissions}
            edits={lists}
            pull={pull}
            drag={drag}
          />
        ) : null
      }
    />
  );

  return (
    <>
      <Stack.Screen
        options={{
          title: board?.name ?? name ?? "",
          headerRight:
            Platform.OS === "ios" || !board
              ? undefined
              : () => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Board actions"
                    hitSlop={12}
                    onPress={() =>
                      Alert.alert(
                        board.name,
                        undefined,
                        [
                          { text: "Share link", onPress: share },
                          ...(canEditBoard
                            ? [{ text: "Settings", onPress: openSettings }]
                            : []),
                          { text: "Cancel", style: "cancel" as const },
                        ],
                        { cancelable: true },
                      )
                    }
                  >
                    <Ionicons
                      name="ellipsis-horizontal"
                      size={22}
                      color={colors.text}
                    />
                  </Pressable>
                ),
        }}
      />
      {Platform.OS === "ios" && board && (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Menu
            icon="ellipsis"
            accessibilityLabel="Board actions"
          >
            <Stack.Toolbar.MenuAction
              icon="square.and.arrow.up"
              onPress={share}
            >
              Share link
            </Stack.Toolbar.MenuAction>
            {canEditBoard && (
              <Stack.Toolbar.MenuAction icon="gearshape" onPress={openSettings}>
                Settings
              </Stack.Toolbar.MenuAction>
            )}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar>
      )}
      {Platform.OS === "ios" ? (
        <GestureHandlerRootView style={{ flex: 1 }}>
          <GestureDetector gesture={drag.gesture}>
            <View style={{ flex: 1 }}>
              {content}
              {lift && board && (
                <View
                  pointerEvents="none"
                  accessibilityElementsHidden
                  style={{ position: "absolute", inset: 0 }}
                >
                  <Animated.View
                    style={[
                      {
                        position: "absolute",
                        left: lift.left,
                        top: lift.top,
                        width: lift.width,
                        shadowColor: "#000",
                        shadowOpacity: 0.25,
                        shadowRadius: 10,
                        shadowOffset: { width: 0, height: 6 },
                      },
                      drag.previewStyle,
                    ]}
                  >
                    {"card" in lift ? (
                      <CardItem card={lift.card} board={board} />
                    ) : (
                      <Column
                        list={lift.list}
                        board={board}
                        height={columnHeight}
                        permissions={permissions}
                        edits={lists}
                        pull={pull}
                        drag={drag}
                        preview={lift}
                        index={lift.origin.index}
                      />
                    )}
                  </Animated.View>
                </View>
              )}
            </View>
          </GestureDetector>
        </GestureHandlerRootView>
      ) : (
        content
      )}
    </>
  );
}

function useListEdits(boardPublicId: string) {
  const queryClient = useQueryClient();
  // Prefix: covers the summary and full views of the board.
  const boardKey = getGetBoardQueryKey(boardPublicId);
  const patch = (fn: (lists: List[]) => List[]) => {
    void queryClient.cancelQueries({ queryKey: boardKey });
    queryClient.setQueriesData<getBoardResponseSuccess>(
      { queryKey: boardKey },
      (old) =>
        old && { ...old, data: { ...old.data, lists: fn(old.data.lists) } },
    );
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: boardKey });
  const mutationKey = ["move-list", boardPublicId];
  const isPending = useIsMutating({ mutationKey }) > 0;
  const move = useMutation({
    mutationKey,
    mutationFn: (change: NonNullable<ReturnType<typeof listMove>>) =>
      updateList(change.publicId, change.data),
    onMutate: (change) => patch((lists) => change.apply(lists)),
    onSuccess: (_, change) => patch((lists) => change.apply(lists)),
    onError: (error: Error, change) => {
      patch((lists) => change.apply(lists, true));
      Alert.alert("Couldn't move the list", error.message);
    },
    onSettled: refresh,
  });
  return {
    add: useMutation({
      mutationFn: (name: string) => createList({ name, boardPublicId }),
      onSettled: refresh,
      onError: (error: Error) =>
        Alert.alert("Couldn't create the list", error.message),
    }),
    move: { mutate: move.mutate, isPending },
    rename: useMutation({
      mutationFn: ({ publicId, name }: { publicId: string; name: string }) =>
        updateList(publicId, { name }),
      onMutate: ({ publicId, name }) =>
        patch((lists) =>
          lists.map((l) => (l.publicId === publicId ? { ...l, name } : l)),
        ),
      onSettled: refresh,
      onError: (error: Error) =>
        Alert.alert("Couldn't rename the list", error.message),
    }),
    remove: useMutation({
      mutationFn: (publicId: string) => deleteList(publicId),
      onMutate: (publicId) =>
        patch((lists) => lists.filter((l) => l.publicId !== publicId)),
      onSettled: refresh,
      onError: (error: Error) =>
        Alert.alert("Couldn't delete the list", error.message),
    }),
  };
}

function Column({
  index,
  preview,
  list,
  board,
  height,
  permissions,
  edits,
  pull,
  drag,
}: {
  index: number;
  preview?: NonNullable<ReturnType<typeof useBoardDrag>["listLift"]>;
  list: List;
  board: Board;
  height: number;
  permissions: string[];
  edits: ReturnType<typeof useListEdits>;
  pull: ReturnType<typeof usePullToRefresh>;
  drag: ReturnType<typeof useBoardDrag>;
}) {
  const { colors, styles } = useTheme();
  const [editing, setEditing] = useState(false);
  const { listLift, cardLift, slot } = drag;
  const shifting = !!listLift && !preview;
  const offset =
    listLift && slot
      ? rowOffset(index, {
          source: listLift.origin.index,
          slot: slot.index,
          stride: COLUMN_WIDTH + GAP,
        })
      : 0;
  const slide = useAnimatedStyle(() => ({
    transform: [
      { translateX: shifting ? withTiming(offset, { duration: 150 }) : 0 },
    ],
  }));
  const layout = columnLayout(list.publicId, cardLift, cardLift ? slot : null);
  // Transforms leave FlatList's content size unchanged. Reserve room for
  // the displaced last row when a different list receives the card.
  const extra =
    layout.source < 0 && layout.slot >= 0 && list.cards.length
      ? layout.stride
      : 0;
  const canCreate = permissions.includes("card:create");
  const canEdit = permissions.includes("list:edit");
  // A list that looks empty during a move can still contain the card on the server.
  const canDelete = permissions.includes("list:delete") && !drag.saving;
  const addCard = () =>
    router.push({
      pathname: "/boards/[boardPublicId]/new-card",
      params: { boardPublicId: board.publicId, listPublicId: list.publicId },
    });
  const rename = () => setEditing(true);
  const confirmDelete = () => {
    // Ends a rename first, so it isn't saved to the deleted list.
    Keyboard.dismiss();
    Alert.alert(
      `Delete ${list.name}?`,
      list.cards.length
        ? "Its cards are deleted too. This can't be undone."
        : "This can't be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => edits.remove.mutate(list.publicId),
        },
      ],
    );
  };

  const more = (
    <View
      style={styles.addCardIcon}
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${list.name} actions`}
    >
      <Feather name="more-horizontal" size={16} color={colors.muted} />
    </View>
  );
  const menu = !(canEdit || canDelete) ? null : Platform.OS === "ios" ? (
    <NativeMenu label={more}>
      {canEdit && (
        <SwiftButton label="Rename" systemImage="pencil" onPress={rename} />
      )}
      {canDelete && (
        <SwiftButton
          label="Delete list"
          systemImage="trash"
          role="destructive"
          onPress={confirmDelete}
        />
      )}
    </NativeMenu>
  ) : (
    <Pressable
      hitSlop={8}
      onPress={() =>
        Alert.alert(
          list.name,
          undefined,
          [
            ...(canEdit ? [{ text: "Rename", onPress: rename }] : []),
            ...(canDelete
              ? [{ text: "Delete list", onPress: confirmDelete }]
              : []),
            { text: "Cancel", style: "cancel" as const },
          ],
          { cancelable: true },
        )
      }
    >
      {more}
    </Pressable>
  );

  return (
    <Animated.View
      ref={
        preview
          ? undefined
          : (node: ComponentRef<typeof View> | null) =>
              drag.registerContainer(list.publicId, node)
      }
      style={[
        styles.column,
        {
          width: COLUMN_WIDTH,
          maxHeight: height,
          opacity: shifting && listLift.list.publicId === list.publicId ? 0 : 1,
        },
        slide,
      ]}
    >
      <View style={styles.columnHeader}>
        <View
          ref={
            !preview && canEdit && !editing
              ? (node) => drag.registerHandle(list.publicId, node)
              : undefined
          }
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            minHeight: 24,
            marginRight: 8,
          }}
        >
          {canEdit && editing ? (
            <InlineInput
              autoFocus
              onFinish={() => setEditing(false)}
              multiline={false}
              value={list.name}
              label="List name"
              maxLength={255}
              style={styles.columnTitle}
              onSave={(name) =>
                edits.rename.mutate({ publicId: list.publicId, name })
              }
            />
          ) : (
            <Text style={styles.columnTitle} numberOfLines={1}>
              {list.name}
            </Text>
          )}
          <Text style={styles.count}>{list.cards.length}</Text>
        </View>
        {canCreate && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Add card to ${list.name}`}
            hitSlop={8}
            style={({ pressed }) => [
              styles.addCardIcon,
              pressed && { backgroundColor: colors.tile },
            ]}
            onPress={addCard}
          >
            <Feather name="plus" size={16} color={colors.muted} />
          </Pressable>
        )}
        {menu}
      </View>
      {preview ? (
        <View style={{ height: preview.bodyHeight, overflow: "hidden" }}>
          {preview.visible.map(({ card, top }) => (
            <View
              key={card.publicId}
              style={{ position: "absolute", top, left: 0, right: 4 }}
            >
              <CardItem card={card} board={board} />
            </View>
          ))}
        </View>
      ) : (
        <FlatList
          style={{ flexGrow: 0, flexShrink: 1 }}
          ref={(node) => drag.registerList(list.publicId, node)}
          scrollEnabled={!drag.lift}
          data={list.cards}
          ListEmptyComponent={
            cardLift ? (
              <View
                style={{
                  height: cardLift.height,
                  marginRight: 4,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderStyle: "dashed",
                  borderColor: colors.muted,
                }}
              />
            ) : undefined
          }
          keyExtractor={(card) => card.publicId}
          contentContainerStyle={{ gap: CARD_GAP, paddingBottom: 4 + extra }}
          refreshControl={<RefreshControl {...pull} />}
          renderItem={({ item, index }) => (
            <CardRow
              card={item}
              board={board}
              drag={drag}
              offset={rowOffset(index, layout)}
            />
          )}
        />
      )}
      {canCreate && (
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [
            styles.addCard,
            pressed && { backgroundColor: colors.tile },
          ]}
          onPress={addCard}
        >
          <Feather name="plus" size={14} color={colors.muted} />
          <Text style={styles.addCardText}>Add card</Text>
        </Pressable>
      )}
    </Animated.View>
  );
}

// Adds lists one after another: the field stays focused.
function NewList({
  width,
  onAdd,
}: {
  width: number;
  onAdd: (name: string) => void;
}) {
  const { colors, styles } = useTheme();
  const [name, setName] = useState("");
  return (
    <View style={[styles.column, styles.columnHeader, { width }]}>
      <Feather name="plus" size={14} color={colors.muted} />
      <TextInput
        accessibilityLabel="New list"
        style={[styles.columnTitle, { flex: 1, padding: 0, paddingLeft: 6 }]}
        placeholder="Add list"
        placeholderTextColor={colors.muted}
        value={name}
        onChangeText={setName}
        onSubmitEditing={() => {
          if (name.trim()) onAdd(name.trim());
          setName("");
        }}
        submitBehavior="submit"
        returnKeyType="done"
        maxLength={255}
        selectionColor={colors.text}
      />
    </View>
  );
}

// Only animate the child. The drag recognizer needs the original row
// bounds even halfway through a slide or after a rapid reversal.
function CardRow({
  card,
  board,
  drag,
  offset,
}: {
  card: Card;
  board: Board;
  drag: ReturnType<typeof useBoardDrag>;
  offset: number;
}) {
  const dragging = !!drag.cardLift;
  const slide = useAnimatedStyle(() => ({
    transform: [
      { translateY: dragging ? withTiming(offset, { duration: 150 }) : 0 },
    ],
  }));

  return (
    <View
      ref={(node) => drag.registerCard(card.publicId, node)}
      style={{
        marginRight: 4,
        opacity: drag.cardLift?.card.publicId === card.publicId ? 0 : 1,
      }}
    >
      <Animated.View style={slide}>
        <CardItem card={card} board={board} drag={drag} />
      </Animated.View>
    </View>
  );
}

// Mirrors apps/web/src/views/board/components/Card.tsx.
function CardItem({
  card,
  board,
  drag,
}: {
  card: Card;
  board: Board;
  drag?: ReturnType<typeof useBoardDrag>;
}) {
  const { colors, styles } = useTheme();
  const labels = board.labels.filter((l) =>
    card.labelPublicIds.includes(l.publicId),
  );
  const members = board.members.filter((m) =>
    card.memberPublicIds.includes(m.publicId),
  );
  const summary = card.summary;
  const due = card.dueDate ? new Date(card.dueDate) : null;
  const overdue = !!due && isBefore(due, startOfDay(new Date()));
  const checklistTotal = summary?.checklistItemCount ?? 0;
  const checklistDone = summary?.completedChecklistItemCount ?? 0;
  const prefix = board.workspace.cardPrefix;
  const hasFooter =
    labels.length > 0 ||
    members.length > 0 ||
    checklistTotal > 0 ||
    summary?.hasDescription ||
    summary?.hasComments ||
    !!due ||
    !!summary?.attachmentCount;

  return (
    <Pressable
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.card,
        pressed && { backgroundColor: colors.cardPressed },
      ]}
      onPress={() => {
        if (drag?.wasDrag(card.publicId)) return;
        router.push({
          pathname: "/cards/[cardPublicId]",
          params: { cardPublicId: card.publicId },
        });
      }}
    >
      {prefix && card.cardNumber != null && (
        <Text style={styles.ticket}>{`${prefix}-${card.cardNumber}`}</Text>
      )}
      <Text style={styles.cardTitle}>{card.title}</Text>
      {hasFooter && (
        <>
          {labels.length > 0 && (
            <View style={styles.badges}>
              {labels.map((l) => (
                <View key={l.publicId} style={styles.badge}>
                  <LabelDot colourCode={l.colourCode} />
                  <Text style={styles.badgeText}>{l.name}</Text>
                </View>
              ))}
            </View>
          )}
          <View style={styles.cardFooter}>
            <View style={styles.icons}>
              {summary?.hasDescription && (
                <Feather name="align-left" size={16} color={colors.muted} />
              )}
              {due && (
                <View style={styles.meta}>
                  <Feather
                    name="clock"
                    size={14}
                    color={overdue ? colors.error : colors.muted}
                  />
                  <Text
                    style={[
                      styles.metaText,
                      overdue && { color: colors.error },
                    ]}
                  >
                    {formatDate(due)}
                  </Text>
                </View>
              )}
              {summary?.hasComments && (
                <Ionicons name="chatbubble" size={15} color={colors.muted} />
              )}
              {!!summary?.attachmentCount && (
                <Feather name="paperclip" size={15} color={colors.muted} />
              )}
            </View>
            <View style={styles.icons}>
              {checklistTotal > 0 && (
                <ChecklistProgress
                  done={checklistDone}
                  total={checklistTotal}
                />
              )}
              {members.length > 0 && (
                <View style={{ flexDirection: "row", paddingLeft: 4 }}>
                  {members.map((m) => (
                    <Avatar
                      key={m.publicId}
                      name={m.user?.name ?? ""}
                      email={m.user?.email ?? m.email ?? ""}
                      paused={m.status === "paused"}
                      overlap
                    />
                  ))}
                </View>
              )}
            </View>
          </View>
        </>
      )}
    </Pressable>
  );
}
