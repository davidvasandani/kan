import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";

import type { ColorTheme } from "~/lib/color-theme";
import { colorTheme, useTheme } from "~/lib/ui";

const options = [
  { value: "dark", label: "Dark", icon: "moon-outline" },
  { value: "light", label: "Light", icon: "sunny-outline" },
  { value: "system", label: "System", icon: "phone-portrait-outline" },
] as const;

export default function AppSettingsScreen() {
  const { colors, styles } = useTheme();
  const [selected, setSelected] = useState(colorTheme.get);

  function choose(theme: ColorTheme) {
    try {
      colorTheme.select(theme);
      setSelected(theme);
    } catch {
      Alert.alert("Couldn’t save color theme", "Please try again.");
    }
  }

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={styles.list}
      contentContainerStyle={{ padding: 20, gap: 10 }}
    >
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        Color Theme
      </Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Color Theme"
        style={{
          backgroundColor: colors.card,
          borderRadius: 16,
          overflow: "hidden",
        }}
      >
        {options.map(({ value, label, icon }) => (
          <Pressable
            key={value}
            accessibilityRole="radio"
            accessibilityLabel={label}
            accessibilityState={{ checked: selected === value }}
            onPress={() => choose(value)}
            style={({ pressed }) => [
              styles.row,
              { minHeight: 50 },
              pressed && { backgroundColor: colors.tile },
            ]}
          >
            <Ionicons name={icon} size={20} color={colors.text} />
            <Text style={styles.rowText}>{label}</Text>
            {selected === value && (
              <Ionicons name="checkmark" size={20} color={colors.link} />
            )}
          </Pressable>
        ))}
      </View>
      <Text style={{ color: colors.prose, fontSize: 13 }}>
        System follows your device’s appearance.
      </Text>
    </ScrollView>
  );
}
