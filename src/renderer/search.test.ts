import { describe, expect, it } from "vitest";
import {
  filterValues,
  matchesFilters,
  matchRanges,
  parseFilterInput,
  parseKindPrefix,
  rankValues,
  resolveKind,
  type SearchableResource,
  searchResources,
} from "./search";

const resource = (kind: string, name: string, namespace?: string, nodeName?: string): SearchableResource => ({
  kind,
  name,
  namespace,
  nodeName,
  uid: `${kind}/${namespace}/${name}`,
});

const resources = [
  resource("Pod", "redis-master-0", "redis", "node-a"),
  resource("Service", "redis", "redis"),
  resource("ConfigMap", "kube-root-ca.crt", "redis"),
  resource("Secret", "redis-password", "redis"),
  resource("Pod", "argocd-api-server-7f9", "argocd", "node-b"),
  resource("Deployment", "argocd-api-server", "argocd"),
  resource("Pod", "nginx-6d4", "web", "node-a"),
  resource("Node", "node-a"),
  resource("Node", "node-b"),
  resource("Namespace", "redis"),
];

const names = (query: string, filters = []) =>
  searchResources(resources, query, filters).map(({ resource }) => `${resource.kind}/${resource.name}`);

describe("searchResources", () => {
  it("ranks name matches above namespace matches", () => {
    const result = names("redis");

    expect(result.slice(0, 2)).toEqual(["Service/redis", "Namespace/redis"]);
    expect(result.indexOf("ConfigMap/kube-root-ca.crt")).toBeGreaterThan(result.indexOf("Secret/redis-password"));
  });

  it("requires every term and lets a kind term narrow the list", () => {
    expect(names("argocd deploy")).toEqual(["Deployment/argocd-api-server"]);
    expect(names("po argocd")).toEqual(["Pod/argocd-api-server-7f9"]);
    expect(names("nginx pod")).toEqual(["Pod/nginx-6d4"]);
  });

  it("prefers a match at the start of a part of the name", () => {
    const result = searchResources([resource("Pod", "xapi"), resource("Pod", "argo-api-1")], "api");

    expect(result.map(({ resource }) => resource.name)).toEqual(["argo-api-1", "xapi"]);
  });

  it("accepts close scattered letters but not far-flung ones", () => {
    expect(names("rt0")).toEqual([]);
    expect(names("ngx")).toEqual(["Pod/nginx-6d4"]);
  });

  it("returns everything that passes the filters for an empty query", () => {
    expect(names("", [{ type: "namespace", value: "argocd" }] as never)).toEqual([
      "Pod/argocd-api-server-7f9",
      "Deployment/argocd-api-server",
    ]);
  });
});

describe("filters", () => {
  it("reads the filter keywords, including ns:", () => {
    expect(parseFilterInput("kind:dep")).toEqual({ type: "kind", value: "dep" });
    expect(parseFilterInput("ns:")).toEqual({ type: "namespace", value: "" });
    expect(parseFilterInput("Namespace: web ")).toEqual({ type: "namespace", value: "web" });
    expect(parseFilterInput("foo:bar")).toBeUndefined();
    expect(parseFilterInput("redis")).toBeUndefined();
  });

  it("finds the pods on a node, and the node itself", () => {
    const onNodeA = resources.filter((r) => matchesFilters(r, [{ type: "node", value: "node-a" }]));

    expect(onNodeA.map((r) => r.name)).toEqual(["redis-master-0", "nginx-6d4", "node-a"]);
  });

  it("treats filters of one type as alternatives and of different types as all required", () => {
    const filters = [
      { type: "kind", value: "Pod" },
      { type: "kind", value: "Service" },
      { type: "namespace", value: "redis" },
    ] as const;

    expect(resources.filter((r) => matchesFilters(r, filters)).map((r) => r.name)).toEqual(["redis-master-0", "redis"]);
  });

  it("counts the values of a filter", () => {
    expect(filterValues(resources, "node")).toEqual(
      new Map([
        ["node-a", 2],
        ["node-b", 1],
      ]),
    );
    expect(filterValues(resources, "namespace").get("redis")).toBe(4);
  });
});

describe("kinds", () => {
  const kinds = ["Pod", "Deployment", "Ingress", "HorizontalPodAutoscaler", "Certificate"];

  it("resolves kubectl short names and plurals", () => {
    expect(resolveKind("po", kinds)).toBe("Pod");
    expect(resolveKind("deploy", kinds)).toBe("Deployment");
    expect(resolveKind("ingresses", kinds)).toBe("Ingress");
    expect(resolveKind("certificates", kinds)).toBe("Certificate");
    expect(resolveKind("hpa", kinds)).toBe("HorizontalPodAutoscaler");
    expect(resolveKind("svc", kinds)).toBeUndefined();
  });

  it("ranks the kind a short name stands for first", () => {
    expect(rankValues(kinds, "deploy", "kind")).toEqual(["Deployment"]);
    expect(rankValues(kinds, "pod", "kind")).toEqual(["Pod", "HorizontalPodAutoscaler"]);
    expect(rankValues(kinds, "", "kind")).toEqual([...kinds].sort());
  });
});

describe("matchRanges", () => {
  it("merges overlapping matches of several terms", () => {
    expect(matchRanges("argocd-api-server", ["api", "pi-s", "argo"])).toEqual([
      [0, 4],
      [7, 12],
    ]);
    expect(matchRanges("redis", [])).toEqual([]);
  });
});

describe("ties", () => {
  it("lists the workloads of a name before its other objects", () => {
    const sameName = [
      resource("ClusterRole", "argocd-server"),
      resource("NetworkPolicy", "argocd-server", "argocd"),
      resource("Deployment", "argocd-server", "argocd"),
      resource("Service", "argocd-server", "argocd"),
    ];

    expect(searchResources(sameName, "argocd-server").map(({ resource }) => resource.kind)).toEqual([
      "Deployment",
      "Service",
      "ClusterRole",
      "NetworkPolicy",
    ]);
  });
});

describe("parseKindPrefix", () => {
  const kinds = ["Pod", "Deployment", "Application", "Node"];

  it("reads any kind of the cluster as a prefix", () => {
    expect(parseKindPrefix("deployment:argo", kinds)).toEqual({ kind: "Deployment", rest: "argo" });
    expect(parseKindPrefix("deploy:", kinds)).toEqual({ kind: "Deployment", rest: "" });
    expect(parseKindPrefix("pod: nginx", kinds)).toEqual({ kind: "Pod", rest: "nginx" });
    expect(parseKindPrefix("applications:x", kinds)).toEqual({ kind: "Application", rest: "x" });
  });

  it("leaves the filter keywords and unknown words alone", () => {
    expect(parseKindPrefix("node:weeb-1", kinds)).toBeUndefined();
    expect(parseKindPrefix("kind:Pod", kinds)).toBeUndefined();
    expect(parseKindPrefix("widget:x", kinds)).toBeUndefined();
    expect(parseKindPrefix("argo", kinds)).toBeUndefined();
  });
});
