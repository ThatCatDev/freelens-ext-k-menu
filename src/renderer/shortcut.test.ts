import { describe, expect, it } from "vitest";
import { matchesShortcut } from "./shortcut";

const key = (key: string, modifiers: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...modifiers,
});

describe("matchesShortcut", () => {
  it("matches Cmd+K with the meta key", () => {
    expect(matchesShortcut(key("k", { metaKey: true }), "Cmd+K")).toBe(true);
    expect(matchesShortcut(key("K", { metaKey: true }), "Cmd+K")).toBe(true);
  });

  it("does not match without the modifier or with the wrong key", () => {
    expect(matchesShortcut(key("k"), "Cmd+K")).toBe(false);
    expect(matchesShortcut(key("j", { metaKey: true }), "Cmd+K")).toBe(false);
  });

  it("rejects extra modifiers", () => {
    expect(matchesShortcut(key("k", { metaKey: true, shiftKey: true }), "Cmd+K")).toBe(false);
    expect(matchesShortcut(key("k", { ctrlKey: true }), "K")).toBe(false);
  });

  it("matches combinations with Ctrl, Alt and Shift", () => {
    expect(matchesShortcut(key("p", { ctrlKey: true, shiftKey: true }), "Ctrl+Shift+P")).toBe(true);
    expect(matchesShortcut(key("p", { ctrlKey: true }), "Ctrl+Shift+P")).toBe(false);
    expect(matchesShortcut(key("x", { altKey: true }), "Alt+X")).toBe(true);
  });
});
