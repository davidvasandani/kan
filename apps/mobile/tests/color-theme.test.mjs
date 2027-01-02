import assert from "node:assert/strict";
import test from "node:test";

import { createColorTheme } from "../src/lib/color-theme.ts";

function fixture(initial) {
  const saved = new Map([["kan_color_theme", initial]]);
  const storage = {
    getItem: (key) => saved.get(key),
    setItem: (key, value) => saved.set(key, value),
  };
  const overrides = [];
  const launch = () =>
    createColorTheme(storage, {
      setColorScheme: (scheme) => overrides.push(scheme),
    });
  return { storage, overrides, launch };
}

test("missing, invalid or unreadable preferences follow the device", () => {
  for (const value of [null, "unknown", "system"]) {
    const { storage, overrides, launch } = fixture(value);
    assert.equal(launch().get(), "system");
    storage.getItem = () => {
      throw new Error("locked");
    };
    assert.equal(launch().get(), "system");
    assert.deepEqual(overrides, ["auto", "auto"]);
  }
});

test("rapid changes persist the last choice and System clears the native override", () => {
  const { overrides, launch } = fixture("light");
  const theme = launch();
  assert.equal(theme.get(), "light");
  theme.select("dark");
  theme.select("light");
  theme.select("dark");
  const restored = launch();
  assert.equal(restored.get(), "dark");
  restored.select("system");
  assert.equal(launch().get(), "system");
  assert.deepEqual(overrides, [
    "light",
    "dark",
    "light",
    "dark",
    "dark",
    "auto",
    "auto",
  ]);
});

test("a failed save keeps the current selection and appearance", () => {
  const { storage, overrides, launch } = fixture("dark");
  const theme = launch();
  storage.setItem = () => {
    throw new Error("locked");
  };
  assert.throws(() => theme.select("system"), /locked/);
  assert.equal(theme.get(), "dark");
  assert.deepEqual(overrides, ["dark"]);
});
