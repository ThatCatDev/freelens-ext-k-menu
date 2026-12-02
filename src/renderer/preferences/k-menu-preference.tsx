import { Renderer } from "@freelensapp/extensions";
import { observer } from "mobx-react";
import React from "react";
import { KMenuPreferencesStore } from "../../common/store";
import { displayShortcut, shortcutFromEvent } from "../shortcut";

const {
  Component: { Checkbox },
} = Renderer;

const preferences = KMenuPreferencesStore.getInstanceOrCreate<KMenuPreferencesStore>();

export const KMenuPreferenceInput = observer(() => {
  const [isRecording, setIsRecording] = React.useState(false);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isRecording) return;

    e.preventDefault();
    e.stopPropagation();

    if (e.key === "Escape") {
      setIsRecording(false);
      return;
    }

    // Undefined while only modifiers are held.
    const shortcut = shortcutFromEvent(e.nativeEvent);

    if (shortcut) {
      preferences.keyboardShortcut = shortcut;
      setIsRecording(false);
    }
  };

  const current = preferences.keyboardShortcut || "Cmd+K";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <Checkbox
        label="Enable K-Menu"
        value={preferences.enabled}
        onChange={(v) => {
          console.log(`[K-MENU-PREFERENCES] K-Menu enabled: ${v}`);
          preferences.enabled = v;
        }}
      />

      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        <label style={{ fontWeight: 500 }}>Keyboard Shortcut</label>
        <input
          type="text"
          readOnly
          placeholder="Click and press keys..."
          value={isRecording ? "Press keys…" : displayShortcut(current)}
          onFocus={() => setIsRecording(true)}
          onBlur={() => setIsRecording(false)}
          onKeyDown={handleKeyDown}
          disabled={!preferences.enabled}
          style={{
            padding: "8px 12px",
            borderRadius: "4px",
            border: "1px solid var(--inputControlBorder, #444)",
            backgroundColor: "var(--inputControlBackground, #1a1a1a)",
            color: "var(--textColorPrimary, #fff)",
            opacity: preferences.enabled ? 1 : 0.5,
            fontSize: "14px",
            outline: isRecording ? "2px solid var(--primary, #4a9eff)" : "none",
            cursor: preferences.enabled ? "pointer" : "not-allowed",
          }}
        />
        <span style={{ fontSize: "12px", color: "var(--textColorSecondary, #888)" }}>
          Click the field and press a key combination; Esc cancels. Cmd is the Command key on macOS and Ctrl on Linux
          and Windows.
        </span>
      </div>
    </div>
  );
});

export const KMenuPreferenceHint = () => (
  <span>
    Configure K-Menu command palette settings. Toggle the palette on/off and customize your keyboard shortcut.
  </span>
);
