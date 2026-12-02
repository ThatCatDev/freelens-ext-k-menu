import { describe, expect, it } from "vitest";
import { displayShortcut, matchesShortcut, shortcutFromEvent } from "./shortcut";

type Modifiers = Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>>;

const key = (key: string, modifiers: Modifiers = {}, code?: string) => ({
  key,
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...modifiers,
});

describe("matchesShortcut on macOS", () => {
  const mac = true;

  it("matches Cmd+K with the Command key", () => {
    expect(matchesShortcut(key("k", { metaKey: true }), "Cmd+K", mac)).toBe(true);
    expect(matchesShortcut(key("K", { metaKey: true }), "Cmd+K", mac)).toBe(true);
    expect(matchesShortcut(key("k", { ctrlKey: true }), "Cmd+K", mac)).toBe(false);
  });

  it("does not match without the modifier, with the wrong key or with extra modifiers", () => {
    expect(matchesShortcut(key("k"), "Cmd+K", mac)).toBe(false);
    expect(matchesShortcut(key("j", { metaKey: true }), "Cmd+K", mac)).toBe(false);
    expect(matchesShortcut(key("k", { metaKey: true, shiftKey: true }), "Cmd+K", mac)).toBe(false);
  });

  it("matches combinations with Ctrl, Alt and Shift", () => {
    expect(matchesShortcut(key("P", { ctrlKey: true, shiftKey: true }), "Ctrl+Shift+P", mac)).toBe(true);
    expect(matchesShortcut(key("p", { ctrlKey: true }), "Ctrl+Shift+P", mac)).toBe(false);
  });

  it("falls back to the physical key when Alt changes the character", () => {
    expect(matchesShortcut(key("˚", { altKey: true }, "KeyK"), "Alt+K", mac)).toBe(true);
  });
});

describe("matchesShortcut on Linux and Windows", () => {
  const mac = false;

  it("reads Cmd as Ctrl", () => {
    expect(matchesShortcut(key("k", { ctrlKey: true }), "Cmd+K", mac)).toBe(true);
    expect(matchesShortcut(key("k", { metaKey: true }), "Cmd+K", mac)).toBe(false);
  });

  it("reads Meta as the Super key", () => {
    expect(matchesShortcut(key("k", { metaKey: true }), "Meta+K", mac)).toBe(true);
  });

  it("matches with a non-Latin layout through the key code", () => {
    expect(matchesShortcut(key("л", { ctrlKey: true }, "KeyK"), "Cmd+K", mac)).toBe(true);
  });

  it("rejects a shortcut it cannot read", () => {
    expect(matchesShortcut(key("k", { ctrlKey: true }), "Hyper+K", mac)).toBe(false);
  });
});

describe("displayShortcut", () => {
  it("uses the macOS symbols on macOS and words elsewhere", () => {
    expect(displayShortcut("Cmd+K", true)).toBe("⌘K");
    expect(displayShortcut("Cmd+Shift+P", true)).toBe("⇧⌘P");
    expect(displayShortcut("Cmd+K", false)).toBe("Ctrl+K");
    expect(displayShortcut("Meta+K", false)).toBe("Super+K");
  });
});

describe("shortcutFromEvent", () => {
  it("records the platform's primary modifier as Cmd", () => {
    expect(shortcutFromEvent(key("k", { metaKey: true }, "KeyK"), true)).toBe("Cmd+K");
    expect(shortcutFromEvent(key("k", { ctrlKey: true }, "KeyK"), false)).toBe("Cmd+K");
    expect(shortcutFromEvent(key("k", { metaKey: true }, "KeyK"), false)).toBe("Meta+K");
  });

  it("names the physical key and ignores a lone modifier", () => {
    expect(shortcutFromEvent(key("P", { ctrlKey: true, shiftKey: true }, "KeyP"), false)).toBe("Cmd+Shift+P");
    expect(shortcutFromEvent(key("Shift", { shiftKey: true }), false)).toBeUndefined();
  });
});
