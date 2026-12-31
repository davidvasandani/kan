import type { EditorBridgeOptions } from "@10play/tentap-editor";
import type { Ref } from "react";
import {
  BlockquoteBridge,
  BoldBridge,
  BulletListBridge,
  CodeBridge,
  CoreBridge,
  darkEditorTheme,
  DEFAULT_TOOLBAR_ITEMS,
  EditorKeyboardAvoidingView,
  HardBreakBridge,
  HeadingBridge,
  HistoryBridge,
  ItalicBridge,
  LinkBridge,
  ListItemBridge,
  OrderedListBridge,
  PlaceholderBridge,
  RichText,
  StrikeBridge,
  Toolbar,
  useEditorBridge,
} from "@10play/tentap-editor";
import {
  router,
  Stack,
  useLocalSearchParams,
  usePreventRemove,
} from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { Alert, Platform, Text, useColorScheme, View } from "react-native";

import { useGetCard, useGetMyPermissions } from "@kan/api-client/hooks";

import { useCardEdits } from "~/lib/card-edits";
import { descriptionFormat, wouldClearMarkdown } from "~/lib/description";
import { MarkdownEditor } from "~/lib/markdown-editor";
import { useTheme } from "~/lib/ui";

// Only formatting web's editor keeps. TenTap's prebuilt editor still accepts
// pasted task lists, colours and images; only a custom editor bundle could
// leave them out.
const TOOLBAR_ITEMS = DEFAULT_TOOLBAR_ITEMS.filter(
  (item) => !["Task list", "Underline"].includes(item.label ?? ""),
);

export default function DescriptionScreen() {
  const { cardPublicId } = useLocalSearchParams<{ cardPublicId: string }>();
  const { styles } = useTheme();
  const card = useGetCard(cardPublicId);
  const data = card.data?.data;
  const workspace = data?.list.board.workspace.publicId ?? "";
  const permissions = useGetMyPermissions(workspace, {
    query: { enabled: !!workspace },
  });
  if (data && permissions.data) {
    return (
      <Editor
        key={cardPublicId}
        cardPublicId={cardPublicId}
        description={data.description ?? ""}
        canEdit={permissions.data.data.permissions.includes("card:edit")}
      />
    );
  }
  return (
    <View style={styles.list}>
      <Text style={styles.empty}>
        {card.error?.message ?? permissions.error?.message ?? "Loading…"}
      </Text>
    </View>
  );
}

function Editor({
  cardPublicId,
  description,
  canEdit,
}: {
  cardPublicId: string;
  description: string;
  canEdit: boolean;
}) {
  const { colors, styles } = useTheme();
  const edits = useCardEdits(cardPublicId);
  const headerHeight = useHeaderHeight();
  const underHeader =
    Platform.OS === "ios" && Number.parseInt(Platform.Version, 10) >= 26;
  // Follow query refreshes until the first edit. Then keep the baseline and
  // source stable, including through optimistic updates and rejected saves.
  const [change, setChange] = useState<{
    initial: string;
    text?: string;
  } | null>(null);
  const initial = change?.initial ?? description;
  const format = descriptionFormat(initial);
  const draft = change?.text ?? initial;
  const html = useRef<HtmlHandle>(null);
  const dirty = change !== null;
  const conflict = dirty && description !== initial;
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  const [leaving, setLeaving] = useState(false);
  const allowLeave = usePreventRemove(dirty && !leaving, ({ repeat }) => {
    if (busy.current) return;
    Alert.alert("Discard changes?", undefined, [
      { text: "Keep editing", style: "cancel" },
      {
        text: "Discard",
        style: "destructive",
        onPress: () => {
          setLeaving(true);
          repeat();
        },
      },
    ]);
  });

  // A revoked permission must disable a draft without destroying the only
  // copy of the edited HTML inside TenTap.
  if ((!canEdit && !dirty) || format === "protected") {
    return (
      <View style={styles.list}>
        <Text style={styles.empty}>
          {canEdit
            ? "Edit this description on the web to preserve its formatting."
            : "You can’t edit this card."}
        </Text>
      </View>
    );
  }

  function unlock() {
    busy.current = false;
    setSaving(false);
  }

  function requestSave() {
    if (!conflict) {
      void save();
      return;
    }
    if (descriptionFormat(description) === "protected") {
      Alert.alert(
        "Description changed",
        "The latest version has formatting that can only be edited on the web.",
      );
      return;
    }
    Alert.alert(
      "Description changed",
      "Replace the newer description with your draft?",
      [
        { text: "Keep editing", style: "cancel" },
        { text: "Replace", style: "destructive", onPress: () => void save() },
      ],
    );
  }

  async function save() {
    if (busy.current || !dirty || !canEdit) return;
    if (format === "markdown" && wouldClearMarkdown(draft)) {
      Alert.alert(
        "This would save as empty",
        "Remove the angle brackets or add a description before saving.",
      );
      return;
    }
    busy.current = true;
    setSaving(true);
    try {
      const value = html.current ? await html.current.getHTML() : draft;
      edits.update.mutate(
        { description: value },
        {
          onSuccess: () => {
            setLeaving(true);
            allowLeave();
            router.back();
          },
          onError: unlock,
        },
      );
    } catch (error) {
      unlock();
      Alert.alert("Couldn't read the description", (error as Error).message);
    }
  }

  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          variant="done"
          tintColor={colors.text}
          disabled={saving || !dirty || !canEdit}
          onPress={requestSave}
        >
          {saving ? "Saving…" : "Save"}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <View
        style={{
          flex: 1,
          paddingTop: (underHeader ? headerHeight : 0) + 12,
          backgroundColor: colors.background,
        }}
      >
        {!canEdit && (
          <Text style={styles.banner}>You can’t edit this card.</Text>
        )}
        {format === "markdown" ? (
          <MarkdownEditor
            value={draft}
            key={initial}
            onChange={(text) =>
              setChange(text === initial ? null : { initial, text })
            }
            disabled={saving || !canEdit}
          />
        ) : (
          <HtmlEditor
            key={initial}
            ref={html}
            description={initial}
            disabled={saving || !canEdit}
            onChange={() => setChange((prev) => prev ?? { initial })}
          />
        )}
      </View>
    </>
  );
}

interface HtmlHandle {
  getHTML: () => Promise<string>;
}

function HtmlEditor({
  ref,
  description,
  disabled,
  onChange,
}: {
  ref: Ref<HtmlHandle>;
  description: string;
  disabled: boolean;
  onChange: () => void;
}) {
  const { colors } = useTheme();
  const dark = useColorScheme() === "dark";
  const css = `
    * { background-color: ${colors.background}; color: ${colors.text}; }
    body { font-family: -apple-system, system-ui, sans-serif; font-size: 15px;
      line-height: 1.5; }
    #root div .ProseMirror { padding: 0 20px; }
    a { color: ${colors.text}; }
    blockquote { border-left: 3px solid ${colors.border}; padding-left: 1rem; }
  `;
  // Typed loosely: the inferred union of every bridge is too deep for tsc.
  const bridges: NonNullable<EditorBridgeOptions["bridgeExtensions"]> = [
    CoreBridge,
    BoldBridge,
    ItalicBridge,
    StrikeBridge,
    CodeBridge,
    BlockquoteBridge,
    HeadingBridge,
    BulletListBridge,
    OrderedListBridge,
    ListItemBridge,
    HardBreakBridge,
    LinkBridge.configureExtension({ openOnClick: false }),
    HistoryBridge,
    PlaceholderBridge.configureExtension({ placeholder: "Add description…" }),
  ];
  // EditorTheme is too deep for tsc to compare against its partial type.
  const theme = (dark ? darkEditorTheme : undefined) as
    EditorBridgeOptions["theme"] | undefined;
  const editor = useEditorBridge({
    autofocus: true,
    avoidIosKeyboard: true,
    initialContent: description,
    theme,
    bridgeExtensions: bridges,
    editable: !disabled,
    onChange,
  });
  // Bridges are read once, so later colours (light/dark) are injected.
  useEffect(() => editor.injectCSS(css, "kan"), [editor, css]);

  useImperativeHandle(ref, () => ({ getHTML: () => editor.getHTML() }), [
    editor,
  ]);

  return (
    <>
      <RichText editor={editor} />
      <EditorKeyboardAvoidingView
        style={{ position: "absolute", width: "100%", bottom: 0 }}
      >
        {!disabled && <Toolbar editor={editor} items={TOOLBAR_ITEMS} />}
      </EditorKeyboardAvoidingView>
    </>
  );
}
