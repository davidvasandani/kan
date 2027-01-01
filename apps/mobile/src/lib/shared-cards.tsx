import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { requireOptionalNativeModule } from "expo";
import { useEffect, useState } from "react";
import {
  Alert,
  AppState,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";

import {
  createCard,
  getGetBoardQueryKey,
  useGetBoards,
  useGetMyPermissions,
} from "@kan/api-client/hooks";

import { useSession } from "./session";
import { shareDescription, shareTitle } from "./share";
import { Button, useTheme } from "./ui";
import { useCurrentWorkspace } from "./workspace";

interface Draft {
  id: string;
  text: string;
  title?: string;
  host?: string;
  posted: boolean;
}

const inbox = requireOptionalNativeModule<{
  list: () => Promise<Draft[]>;
  remove: (id: string, posted: boolean) => Promise<void>;
}>("KanShare");

export function SharedCards() {
  const { styles } = useTheme();
  const [selected, select] = useState<Draft>();
  const { data, refetch, isError } = useQuery({
    queryKey: ["shared-drafts"],
    queryFn: () => inbox?.list() ?? [],
    networkMode: "always",
    gcTime: 0,
    retry: false,
  });
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refetch();
    });
    return () => subscription.remove();
  }, [refetch]);

  if (isError && !selected)
    return (
      <Button
        title="Retry loading shared drafts"
        onPress={() => void refetch()}
      />
    );
  if (!data?.length && !selected) return null;
  return (
    <View style={{ gap: 12, marginBottom: 12 }}>
      <Text style={styles.tileName}>Shared drafts</Text>
      {data?.map((draft) => (
        <Pressable
          key={draft.id}
          accessibilityRole="button"
          style={styles.tile}
          onPress={() => select(draft)}
        >
          <Text style={styles.tileName} numberOfLines={2}>
            {draft.title ?? draft.text}
          </Text>
          {draft.host && draft.host !== draft.title && (
            <Text style={styles.tileMeta}>{draft.host}</Text>
          )}
          <Text style={styles.tileMeta}>
            {draft.posted
              ? "Card created · Remove draft"
              : "Review and create card"}
          </Text>
        </Pressable>
      ))}
      {selected && (
        <Review
          draft={selected}
          close={() => select(undefined)}
          remove={async (posted) => {
            try {
              await inbox?.remove(selected.id, posted);
            } finally {
              await refetch();
            }
            select(undefined);
          }}
        />
      )}
    </View>
  );
}

function Review({
  draft,
  close,
  remove,
}: {
  draft: Draft;
  close: () => void;
  remove: (posted: boolean) => Promise<void>;
}) {
  const { colors, styles } = useTheme();
  const { server } = useSession();
  const client = useQueryClient();
  const [title, setTitle] = useState(
    () => draft.title ?? shareTitle(draft.text),
  );
  const [text, setText] = useState(draft.text);
  const [boardId, setBoard] = useState("");
  const [listId, setList] = useState("");
  // Opening a draft refreshes list names and permissions, including after
  // editing a list on a board while the Boards screen stayed mounted.
  const workspace = useCurrentWorkspace();
  const workspaceId = workspace.current?.publicId ?? "";
  const options = {
    query: { enabled: !!workspaceId, refetchOnMount: "always" as const },
  };
  const results = useGetBoards(workspaceId, { type: "regular" }, options);
  const permissions = useGetMyPermissions(workspaceId, options);
  const boards = results.data?.data.results ?? [];
  const failed = workspace.isError || results.isError || permissions.isError;
  const loading =
    workspace.isPending ||
    (!!workspaceId &&
      (results.isPending ||
        results.isFetching ||
        permissions.isPending ||
        permissions.isFetching));
  const canCreate =
    !failed &&
    !loading &&
    permissions.data?.data.permissions.includes("card:create");
  const board = boards.find((b) => b.publicId === boardId);
  const list = board?.lists.find((l) => l.publicId === listId);
  const description = shareDescription(text);
  const tooLong = description.length > 10000;

  const clear = useMutation({
    mutationFn: remove,
    networkMode: "always",
    onError: () =>
      Alert.alert("Couldn’t remove this draft", "Try removing it again."),
  });
  const create = useMutation({
    mutationKey: ["create-card"],
    networkMode: "always",
    mutationFn: () =>
      createCard({
        title: title.trim(),
        description,
        listPublicId: listId,
        position: "start",
        labelPublicIds: [],
        memberPublicIds: [],
        dueDate: null,
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: getGetBoardQueryKey(boardId) });
      clear.mutate(true);
    },
    onError: (error: Error) =>
      Alert.alert("Couldn’t create the card", error.message),
  });
  const busy = create.isPending || clear.isPending;
  const ready =
    !!canCreate &&
    !!list &&
    !!title.trim() &&
    !!text.trim() &&
    !tooLong &&
    !busy;
  const choices = (
    items: { publicId: string; name: string }[],
    value: string,
    choose: (id: string) => void,
  ) =>
    items.map((item) => (
      <Pressable
        key={item.publicId}
        style={styles.row}
        accessibilityRole="radio"
        accessibilityState={{ checked: item.publicId === value }}
        disabled={busy}
        onPress={() => choose(item.publicId)}
      >
        <Text style={styles.rowText}>{item.name}</Text>
        {item.publicId === value && (
          <Text style={{ color: colors.text }}>✓</Text>
        )}
      </Pressable>
    ));

  return (
    <Modal
      visible
      presentationStyle="pageSheet"
      animationType="slide"
      onRequestClose={() => {
        if (!busy) close();
      }}
    >
      <ScrollView
        style={styles.list}
        contentContainerStyle={[styles.sheetBody, { paddingBottom: 50 }]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <View style={styles.row}>
          <Text style={styles.rowText}>Shared draft</Text>
          <Button title="Close" variant="link" loading={busy} onPress={close} />
        </View>
        {create.isSuccess || draft.posted ? (
          <>
            <Text style={styles.tileName}>Card created</Text>
            <Button
              title="Remove saved draft"
              loading={clear.isPending}
              onPress={() => clear.mutate(false)}
            />
          </>
        ) : (
          <>
            <Text style={styles.tileMeta}>
              {server} · {workspace.current?.name ?? "No workspace"}
            </Text>
            <TextInput
              style={styles.input}
              accessibilityLabel="Card title"
              placeholder="Card title"
              placeholderTextColor={colors.muted}
              value={title}
              onChangeText={setTitle}
              maxLength={2000}
              editable={!busy}
            />
            <TextInput
              style={[styles.input, { minHeight: 96, maxHeight: 220 }]}
              accessibilityLabel="Description"
              multiline
              value={text}
              onChangeText={setText}
              editable={!busy}
            />
            {tooLong && (
              <Text style={styles.error}>
                Shorten the description to fit the card.
              </Text>
            )}
            {failed ? (
              <Button
                title="Retry loading destinations"
                variant="secondary"
                onPress={() => {
                  void workspace.refetch();
                  if (workspaceId) {
                    void results.refetch();
                    void permissions.refetch();
                  }
                }}
              />
            ) : loading ? (
              <Text style={styles.tileMeta}>Loading destinations…</Text>
            ) : !canCreate ? (
              <Text style={styles.tileMeta}>
                Choose a workspace where you can create cards.
              </Text>
            ) : (
              <>
                <Text style={styles.tileName}>
                  {boards.length ? "Board" : "No boards yet"}
                </Text>
                {choices(boards, boardId, (id) => {
                  setBoard(id);
                  setList("");
                })}
                {board && (
                  <>
                    <Text style={styles.tileName}>
                      {board.lists.length ? "List" : "No lists on this board"}
                    </Text>
                    {choices(board.lists, listId, setList)}
                  </>
                )}
              </>
            )}
            {board && list && (
              <Text style={styles.tileMeta}>
                {board.name} → {list.name}
              </Text>
            )}
            <Button
              title="Create card"
              disabled={!ready}
              loading={create.isPending}
              onPress={() => {
                if (
                  ready &&
                  !client.isMutating({ mutationKey: ["create-card"] })
                )
                  create.mutate();
              }}
            />
            <Button
              title="Discard draft"
              variant="secondary"
              disabled={busy}
              onPress={() =>
                Alert.alert("Discard this shared draft?", undefined, [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Discard",
                    style: "destructive",
                    onPress: () => clear.mutate(false),
                  },
                ])
              }
            />
          </>
        )}
      </ScrollView>
    </Modal>
  );
}
