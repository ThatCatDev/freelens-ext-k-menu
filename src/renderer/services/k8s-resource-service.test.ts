import { describe, expect, it } from "vitest";
import { findStoreForKind, toResource } from "./k8s-resource-service";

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

  it("skips objects without metadata", () => {
    expect(toResource({}, {})).toBeUndefined();
  });
});
