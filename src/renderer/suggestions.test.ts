import { describe, expect, it } from "vitest";
import { rankSuggestions } from "./suggestions";

const kinds = ["HorizontalPodAutoscaler", "Pod", "PodDisruptionBudget", "PodTemplate", "Deployment"];

describe("rankSuggestions", () => {
  it("puts an exact match first, then prefixes, then substrings", () => {
    expect(rankSuggestions(kinds, "Pod", 10)).toEqual([
      "Pod",
      "PodDisruptionBudget",
      "PodTemplate",
      "HorizontalPodAutoscaler",
    ]);
  });

  it("ignores case and drops values that do not contain the query", () => {
    expect(rankSuggestions(kinds, "dep", 10)).toEqual(["Deployment"]);
  });

  it("removes duplicates and applies the limit after ranking", () => {
    expect(rankSuggestions(["b-pod", "pod", "pod", "a-pod"], "pod", 2)).toEqual(["pod", "a-pod"]);
  });
});
