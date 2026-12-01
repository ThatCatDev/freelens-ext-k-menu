/**
 * The resources last opened from the palette, per cluster, newest first. They
 * head the list when nothing is typed yet. Kept in the root window's
 * localStorage, so they survive a restart.
 */

const limit = 8;
const keyPrefix = "k-menu:recent:";

export class RecentResources {
  constructor(private readonly storage: Pick<Storage, "getItem" | "setItem"> | undefined = globalThis.localStorage) {}

  get(clusterId: string): string[] {
    try {
      const value = JSON.parse(this.storage?.getItem(keyPrefix + clusterId) ?? "[]");

      return Array.isArray(value) ? value.filter((uid): uid is string => typeof uid === "string") : [];
    } catch {
      return [];
    }
  }

  add(clusterId: string, uid: string): void {
    const uids = [uid, ...this.get(clusterId).filter((other) => other !== uid)].slice(0, limit);

    try {
      this.storage?.setItem(keyPrefix + clusterId, JSON.stringify(uids));
    } catch {
      // A full or unavailable storage only costs the history.
    }
  }
}
