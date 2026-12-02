import { describe, expect, it } from "vitest";
import { findStoreForKind, settleWithLimit, toResource } from "./k8s-resource-service";

const store = (kind: string, apiVersionWithGroup: string) => ({ api: { kind, apiVersionWithGroup } });

describe("findStoreForKind", () => {
  const K8sApi = {
    podsStore: store("Pod", "v1"),
    configMapStore: store("ConfigMap", "v1"),
    pvcStore: store("PersistentVolumeClaim", "v1"),
    hpaStore: store("HorizontalPodAutoscaler", "autoscaling/v2"),
    hpaV1Store: store("HorizontalPodAutoscaler", "autoscaling/v1"),
    Pod: class {},
    get brokenStore(): never {
      throw new Error("not in this frame");
    },
  };

  it("finds stores whose names do not follow the kind", () => {
    expect(findStoreForKind(K8sApi, "Pod")).toBe(K8sApi.podsStore);
    expect(findStoreForKind(K8sApi, "ConfigMap")).toBe(K8sApi.configMapStore);
    expect(findStoreForKind(K8sApi, "PersistentVolumeClaim")).toBe(K8sApi.pvcStore);
  });

  it("prefers the store of the same API version", () => {
    expect(findStoreForKind(K8sApi, "HorizontalPodAutoscaler", "autoscaling/v1")).toBe(K8sApi.hpaV1Store);
    expect(findStoreForKind(K8sApi, "HorizontalPodAutoscaler", "autoscaling/v9")).toBe(K8sApi.hpaStore);
  });

  it("answers undefined for an unknown kind, skipping stores that throw", () => {
    expect(findStoreForKind(K8sApi, "Widget")).toBeUndefined();
  });
});

describe("toResource", () => {
  it("keeps the host's selfLink and drops an empty namespace", () => {
    const item = {
      kind: "ClusterRole",
      apiVersion: "rbac.authorization.k8s.io/v1",
      metadata: { name: "admin", uid: "u1", namespace: "" },
      selfLink: "/apis/rbac.authorization.k8s.io/v1/clusterroles/admin",
    };

    expect(toResource(item, {})).toEqual({
      kind: "ClusterRole",
      name: "admin",
      namespace: undefined,
      uid: "u1",
      apiVersion: "rbac.authorization.k8s.io/v1",
      selfLink: "/apis/rbac.authorization.k8s.io/v1/clusterroles/admin",
    });
  });

  it("keeps the node a pod runs on", () => {
    const pod = { kind: "Pod", metadata: { name: "p", uid: "u2", namespace: "web" }, spec: { nodeName: "node-a" } };

    expect(toResource(pod, {})?.nodeName).toBe("node-a");
  });

  it("skips objects without metadata", () => {
    expect(toResource({}, {})).toBeUndefined();
  });
});

describe("settleWithLimit", () => {
  it("runs at most `limit` tasks at once and keeps the order of the results", async () => {
    let running = 0;
    let most = 0;
    const results = await settleWithLimit([5, 1, 4, 2, 3, 0], 2, async (ms) => {
      running++;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, ms));
      running--;

      if (ms === 4) throw new Error("four");

      return ms * 10;
    });

    expect(most).toBe(2);
    expect(results.map((r) => (r.status === "fulfilled" ? r.value : "x"))).toEqual([50, 10, "x", 20, 30, 0]);
  });

  it("answers an empty list at once", async () => {
    expect(await settleWithLimit([], 4, async () => 1)).toEqual([]);
  });
});
