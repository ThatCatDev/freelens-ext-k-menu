/**
 * Whether a keydown matches a shortcut such as "Cmd+K" or "Ctrl+Shift+P".
 *
 * "Cmd" is the Command key on macOS and Ctrl elsewhere, the way desktop apps
 * name their shortcuts, so the default Cmd+K is Ctrl+K on Linux and Windows.
 * Before, it meant the Super/Windows key there, which the desktop keeps for
 * itself (Win+K opens Cast on Windows). "Meta", "Super" and "Win" name that key
 * on every platform. Modifiers must match exactly: Cmd+K does not answer
 * Cmd+Shift+K.
 */

type ShortcutEvent = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"> &
  Partial<Pick<KeyboardEvent, "code">>;

export function isMacPlatform(): boolean {
  const platform =
    (globalThis.navigator as { userAgentData?: { platform?: string } } | undefined)?.userAgentData?.platform ??
    globalThis.navigator?.platform ??
    "";

  return /mac/i.test(platform);
}

interface ParsedShortcut {
  key: string;
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

export function parseShortcut(shortcut: string, mac: boolean): ParsedShortcut | undefined {
  const parts = shortcut
    .split("+")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const key = parts.pop();

  if (!key) {
    return undefined;
  }

  const parsed: ParsedShortcut = { key, meta: false, ctrl: false, alt: false, shift: false };

  for (const modifier of parts) {
    switch (modifier) {
      case "cmd":
      case "command":
      case "mod":
        if (mac) parsed.meta = true;
        else parsed.ctrl = true;
        break;
      case "meta":
      case "super":
      case "win":
        parsed.meta = true;
        break;
      case "ctrl":
      case "control":
        parsed.ctrl = true;
        break;
      case "alt":
      case "option":
        parsed.alt = true;
        break;
      case "shift":
        parsed.shift = true;
        break;
      default:
        return undefined;
    }
  }

  return parsed;
}

export function matchesShortcut(event: ShortcutEvent, shortcut: string, mac = isMacPlatform()): boolean {
  const parsed = parseShortcut(shortcut, mac);

  if (!parsed) {
    return false;
  }

  if (
    event.metaKey !== parsed.meta ||
    event.ctrlKey !== parsed.ctrl ||
    event.altKey !== parsed.alt ||
    event.shiftKey !== parsed.shift
  ) {
    return false;
  }

  if (event.key.toLowerCase() === parsed.key) {
    return true;
  }

  // With a non-Latin layout, or with Alt held on macOS, `key` is another
  // character; the physical key still says which letter or digit it is.
  const code = event.code ?? "";

  return code === `Key${parsed.key.toUpperCase()}` || code === `Digit${parsed.key}`;
}

/**
 * How the shortcut reads on this platform, for the preferences and the footer:
 * "Cmd+K" shows as ⌘K on macOS and Ctrl+K elsewhere.
 */
export function displayShortcut(shortcut: string, mac = isMacPlatform()): string {
  const parsed = parseShortcut(shortcut, mac);

  if (!parsed) {
    return shortcut;
  }

  const key = parsed.key.length === 1 ? parsed.key.toUpperCase() : parsed.key[0].toUpperCase() + parsed.key.slice(1);

  if (mac) {
    return `${parsed.ctrl ? "⌃" : ""}${parsed.alt ? "⌥" : ""}${parsed.shift ? "⇧" : ""}${parsed.meta ? "⌘" : ""}${key}`;
  }

  return [parsed.ctrl && "Ctrl", parsed.meta && "Super", parsed.alt && "Alt", parsed.shift && "Shift", key]
    .filter(Boolean)
    .join("+");
}

/**
 * The shortcut string a key press records in the preferences: the Command key
 * on macOS and Ctrl elsewhere are saved as "Cmd", so the setting means the same
 * key on every platform; the Super/Windows key is saved as "Meta".
 */
export function shortcutFromEvent(event: ShortcutEvent, mac = isMacPlatform()): string | undefined {
  if (["Meta", "Control", "Alt", "Shift", "OS"].includes(event.key)) {
    return undefined;
  }

  const modifiers: string[] = [];

  if (mac) {
    if (event.ctrlKey) modifiers.push("Ctrl");
    if (event.metaKey) modifiers.push("Cmd");
  } else {
    if (event.ctrlKey) modifiers.push("Cmd");
    if (event.metaKey) modifiers.push("Meta");
  }

  if (event.altKey) modifiers.push("Alt");
  if (event.shiftKey) modifiers.push("Shift");

  // With Alt or Shift, `key` is the produced character ("å", "K"); name the
  // physical key instead.
  const fromCode = /^Key([A-Z])$/.exec(event.code ?? "")?.[1] ?? /^Digit(\d)$/.exec(event.code ?? "")?.[1];
  const key = fromCode ?? (event.key.length === 1 ? event.key.toUpperCase() : event.key);

  return [...modifiers, key].join("+");
}
