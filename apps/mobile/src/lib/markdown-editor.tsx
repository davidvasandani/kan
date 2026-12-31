import type { ComponentRef } from "react";
import Feather from "@expo/vector-icons/Feather";
import { useEffect, useRef, useState } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { MarkdownAction } from "./description";
import { formatSelection } from "./description";
import { DescriptionBody } from "./rich-text";
import { FONTS, useTheme } from "./ui";

const tools = [
  ["bold", "Bold", "bold"],
  ["italic", "Italic", "italic"],
  ["heading", "Heading", "type"],
  ["list", "Bullet list", "list"],
  ["link", "Insert link", "link"],
  ["image", "Insert image", "image"],
  ["code", "Inline code", "code"],
  ["quote", "Block quote", "align-left"],
] as const;

export function MarkdownEditor({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (text: string) => void;
  disabled: boolean;
}) {
  const { colors, styles } = useTheme();
  const insets = useSafeAreaInsets();
  // The sheet starts below the top of the window. KeyboardAvoidingView
  // measures in parent coordinates, leaving the toolbar behind the keyboard.
  const [keyboard, setKeyboard] = useState(0);
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    const show = Keyboard.addListener("keyboardWillChangeFrame", (event) => {
      Keyboard.scheduleLayoutAnimation(event);
      setKeyboard(event.endCoordinates.height);
    });
    const hide = Keyboard.addListener("keyboardWillHide", () => setKeyboard(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  // iOS places the initial caret at the end without a selection event.
  const selection = useRef({ start: value.length, end: value.length });
  const [preview, setPreview] = useState(false);

  useEffect(() => {
    if (!preview) {
      const { start, end } = selection.current;
      input.current?.setSelection(start, end);
    }
  }, [preview]);

  function format(action: MarkdownAction) {
    const { text, start, end } = formatSelection(
      value,
      selection.current,
      action,
    );
    onChange(text);
    input.current?.focus();
    requestAnimationFrame(() => input.current?.setSelection(start, end));
  }

  return (
    <View style={{ flex: 1, paddingBottom: Math.max(insets.bottom, keyboard) }}>
      <View
        style={{
          flexDirection: "row",
          marginHorizontal: 20,
          borderRadius: 10,
          backgroundColor: colors.tile,
          padding: 3,
        }}
      >
        {["Markdown", "Preview"].map((label, i) => {
          const selected = preview === (i === 1);
          return (
            <Pressable
              key={label}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => setPreview(i === 1)}
              style={{
                flex: 1,
                alignItems: "center",
                paddingVertical: 8,
                borderRadius: 8,
                backgroundColor: selected ? colors.card : undefined,
              }}
            >
              <Text style={styles.sectionTitle}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      {preview ? (
        <ScrollView
          contentContainerStyle={{
            padding: 20,
          }}
        >
          {value.trim() ? (
            <DescriptionBody source={value} />
          ) : (
            <Text style={styles.prose}>No description</Text>
          )}
        </ScrollView>
      ) : (
        <>
          <TextInput
            ref={input}
            autoFocus
            multiline
            editable={!disabled}
            accessibilityLabel="Markdown description"
            placeholder="Add description…"
            placeholderTextColor={colors.muted}
            style={{
              flex: 1,
              margin: 20,
              padding: 0,
              color: colors.text,
              fontFamily: FONTS["400"],
              fontSize: 16,
              lineHeight: 24,
              textAlignVertical: "top",
            }}
            value={value}
            onChangeText={onChange}
            onSelectionChange={(event) => {
              selection.current = event.nativeEvent.selection;
            }}
          />
          <View
            style={{
              borderTopWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.card,
            }}
          >
            <ScrollView
              horizontal
              keyboardShouldPersistTaps="always"
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{
                flexGrow: 1,
                justifyContent: "space-evenly",
                paddingHorizontal: 6,
              }}
            >
              {tools.map(([action, label, icon]) => (
                <Pressable
                  key={action}
                  disabled={disabled}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  onPress={() => format(action)}
                  style={({ pressed }) => ({
                    width: 44,
                    height: 46,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: pressed ? 0.5 : 1,
                  })}
                >
                  <Feather name={icon} size={19} color={colors.text} />
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </>
      )}
    </View>
  );
}
