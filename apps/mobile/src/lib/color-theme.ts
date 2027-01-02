import type * as SecureStore from "expo-secure-store";
import type { Appearance } from "react-native";

const THEME_KEY = "kan_color_theme";
export type ColorTheme = "dark" | "light" | "system";

// Keep the choice separate from useColorScheme(), which only reports the
// effective appearance. Resetting the override resumes live system changes.
export function createColorTheme(
  storage: Pick<typeof SecureStore, "getItem" | "setItem">,
  appearance: Pick<typeof Appearance, "setColorScheme">,
) {
  let current: ColorTheme = "system";
  try {
    const saved = storage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") current = saved;
  } catch {
    // An unavailable keychain shouldn't block startup.
  }

  function apply(theme: ColorTheme) {
    appearance.setColorScheme(theme === "system" ? "auto" : theme);
    current = theme;
  }
  apply(current);

  return {
    get: () => current,
    select(theme: ColorTheme) {
      storage.setItem(THEME_KEY, theme);
      apply(theme);
    },
  };
}
