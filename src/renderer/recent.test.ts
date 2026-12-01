import { describe, expect, it } from "vitest";
import { RecentResources } from "./recent";

function memoryStorage() {
  const values = new Map<string, string>();

  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

describe("RecentResources", () => {
  it("keeps the newest first, without duplicates, per cluster", () => {
    const recent = new RecentResources(memoryStorage());

    recent.add("c1", "a");
    recent.add("c1", "b");
    recent.add("c1", "a");
    recent.add("c2", "z");

    expect(recent.get("c1")).toEqual(["a", "b"]);
    expect(recent.get("c2")).toEqual(["z"]);
  });

  it("keeps eight", () => {
    const recent = new RecentResources(memoryStorage());

    for (let i = 0; i < 10; i++) recent.add("c", String(i));

    expect(recent.get("c")).toEqual(["9", "8", "7", "6", "5", "4", "3", "2"]);
  });

  it("survives a corrupt value and a missing storage", () => {
    const storage = memoryStorage();

    storage.setItem("k-menu:recent:c", "{not json");
    expect(new RecentResources(storage).get("c")).toEqual([]);
    expect(new RecentResources(undefined).get("c")).toEqual([]);
  });
});
