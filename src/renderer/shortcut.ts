/**
 * Whether a keydown matches a shortcut such as "Cmd+K" or "Ctrl+Shift+P".
 */
export function matchesShortcut(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
  shortcut: string,
): boolean {
  const parts = shortcut
    .toLowerCase()
    .split("+")
    .map((p) => p.trim());
  const key = parts[parts.length - 1];
  const modifiers = parts.slice(0, -1);

  if (event.key.toLowerCase() !== key) {
    return false;
  }

  const hasCmd = modifiers.includes("cmd") || modifiers.includes("meta");
  const hasCtrl = modifiers.includes("ctrl");
  const hasAlt = modifiers.includes("alt");
  const hasShift = modifiers.includes("shift");

  const cmdPressed = event.metaKey || (hasCtrl && event.ctrlKey);
  const ctrlPressed = event.ctrlKey;
  const altPressed = event.altKey;
  const shiftPressed = event.shiftKey;

  if (hasCmd && !cmdPressed) return false;
  if (hasCtrl && !ctrlPressed) return false;
  if (hasAlt && !altPressed) return false;
  if (hasShift && !shiftPressed) return false;

  if (!hasCmd && (event.metaKey || (event.ctrlKey && !hasCtrl))) return false;
  if (!hasCtrl && event.ctrlKey && !cmdPressed) return false;
  if (!hasAlt && event.altKey) return false;
  if (!hasShift && event.shiftKey) return false;

  return true;
}
