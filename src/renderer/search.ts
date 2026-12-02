/**
 * Resource search for the palette: filters, ranking and the matched ranges to
 * highlight. Pure functions, so they are tested without a cluster.
 */

export interface SearchableResource {
  kind: string;
  name: string;
  namespace?: string;
  uid: string;
  /** The node a pod runs on. */
  nodeName?: string;
}

export type FilterType = "kind" | "namespace" | "node";

export interface Filter {
  type: FilterType;
  value: string;
}

/** The keywords a filter can be typed with: `kind:`, `namespace:` or `ns:`, `node:`. */
export const filterKeywords: Record<string, FilterType> = {
  kind: "kind",
  namespace: "namespace",
  ns: "namespace",
  node: "node",
};

/** `kind:dep` → the filter being typed, or undefined when the text is not one. */
export function parseFilterInput(text: string): { type: FilterType; value: string } | undefined {
  const match = /^(\w+):(.*)$/s.exec(text);
  const type = match && filterKeywords[match[1].toLowerCase()];

  return type ? { type, value: match[2].trim() } : undefined;
}

/**
 * A kind used as a prefix, `deployment:argo` or `po:`, which stands for the
 * filter kind:Deployment and the search "argo". Any kind the cluster has works,
 * by name, plural or kubectl short name; the filter keywords keep their own
 * meaning (`node:` is the node filter).
 */
export function parseKindPrefix(text: string, kinds: Iterable<string>): { kind: string; rest: string } | undefined {
  const match = /^([A-Za-z][\w.-]*):(.*)$/s.exec(text);

  if (!match || filterKeywords[match[1].toLowerCase()]) {
    return undefined;
  }

  const kind = resolveKind(match[1], kinds);

  return kind ? { kind, rest: match[2].trimStart() } : undefined;
}

/**
 * kubectl's short names and plurals of the built-in kinds, so `kind:deploy`,
 * `po` or `svc` find what kubectl would.
 */
const kindAliases: Record<string, string> = {
  po: "Pod",
  pods: "Pod",
  deploy: "Deployment",
  deployments: "Deployment",
  sts: "StatefulSet",
  statefulsets: "StatefulSet",
  ds: "DaemonSet",
  daemonsets: "DaemonSet",
  rs: "ReplicaSet",
  replicasets: "ReplicaSet",
  jobs: "Job",
  cj: "CronJob",
  cronjobs: "CronJob",
  svc: "Service",
  services: "Service",
  ing: "Ingress",
  ingresses: "Ingress",
  netpol: "NetworkPolicy",
  networkpolicies: "NetworkPolicy",
  ep: "Endpoints",
  cm: "ConfigMap",
  configmaps: "ConfigMap",
  secrets: "Secret",
  pv: "PersistentVolume",
  persistentvolumes: "PersistentVolume",
  pvc: "PersistentVolumeClaim",
  persistentvolumeclaims: "PersistentVolumeClaim",
  sc: "StorageClass",
  storageclasses: "StorageClass",
  sa: "ServiceAccount",
  serviceaccounts: "ServiceAccount",
  roles: "Role",
  rolebindings: "RoleBinding",
  clusterroles: "ClusterRole",
  clusterrolebindings: "ClusterRoleBinding",
  ns: "Namespace",
  namespaces: "Namespace",
  no: "Node",
  nodes: "Node",
  limits: "LimitRange",
  limitranges: "LimitRange",
  quota: "ResourceQuota",
  resourcequotas: "ResourceQuota",
  hpa: "HorizontalPodAutoscaler",
  pdb: "PodDisruptionBudget",
  crd: "CustomResourceDefinition",
  crds: "CustomResourceDefinition",
  pc: "PriorityClass",
  ev: "Event",
  events: "Event",
};

/**
 * The kind among `kinds` that `text` names, by its name in any case, a kubectl
 * short name or its plural ("Ingresses", "certificates").
 */
export function resolveKind(text: string, kinds: Iterable<string>): string | undefined {
  const lower = text.toLowerCase();

  if (!lower) {
    return undefined;
  }

  const known = Array.from(kinds);
  const byLower = new Map(known.map((kind) => [kind.toLowerCase(), kind]));
  const alias = kindAliases[lower];

  if (byLower.has(lower)) return byLower.get(lower);
  if (alias && byLower.has(alias.toLowerCase())) return byLower.get(alias.toLowerCase());
  if (lower.endsWith("es") && byLower.has(lower.slice(0, -2))) return byLower.get(lower.slice(0, -2));
  if (lower.endsWith("s") && byLower.has(lower.slice(0, -1))) return byLower.get(lower.slice(0, -1));

  return undefined;
}

export function matchesFilters(resource: SearchableResource, filters: readonly Filter[]): boolean {
  // Filters of one type are alternatives (kind:Pod kind:Service), of different
  // types all apply.
  const byType = new Map<FilterType, string[]>();

  for (const filter of filters) {
    byType.set(filter.type, [...(byType.get(filter.type) ?? []), filter.value.toLowerCase()]);
  }

  for (const [type, values] of byType) {
    const matches = values.some((value) => {
      switch (type) {
        case "kind":
          return resource.kind.toLowerCase() === value;
        case "namespace":
          return resource.namespace?.toLowerCase() === value;
        case "node":
          return (
            resource.nodeName?.toLowerCase() === value ||
            (resource.kind === "Node" && resource.name.toLowerCase() === value)
          );
      }

      return false;
    });

    if (!matches) {
      return false;
    }
  }

  return true;
}

/** The values a filter of `type` can take in `resources`, with how many resources each matches. */
export function filterValues(resources: readonly SearchableResource[], type: FilterType): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (value: string | undefined) => {
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  };

  for (const resource of resources) {
    switch (type) {
      case "kind":
        add(resource.kind);
        break;
      case "namespace":
        add(resource.namespace);
        break;
      case "node":
        add(resource.nodeName);
        break;
    }
  }

  if (type === "node") {
    // A node without pods is still a value.
    for (const resource of resources) {
      if (resource.kind === "Node" && !counts.has(resource.name)) counts.set(resource.name, 0);
    }
  }

  return counts;
}

/**
 * Orders values for a typed query: an exact match (or the kind a short name
 * stands for) first, then the values that start with the query, then the ones
 * that contain it, each group alphabetically.
 */
export function rankValues(values: Iterable<string>, query: string, type?: FilterType): string[] {
  const all = Array.from(new Set(values));
  const needle = query.toLowerCase();
  const aliased = type === "kind" ? resolveKind(query, all) : undefined;
  const rank = (value: string) => {
    const lower = value.toLowerCase();

    if (value === aliased || lower === needle) return 0;
    if (lower.startsWith(needle)) return 1;
    return 2;
  };

  return all
    .filter((value) => value === aliased || value.toLowerCase().includes(needle))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export function searchTerms(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

const wordBoundary = /[-_.:/]/;

/**
 * How well one term matches a resource, 0 for no match. The name counts most:
 * the whole name, then its start, then the start of one of its parts
 * ("api" in "argocd-api-server"), then anywhere in it. A kind or namespace
 * match counts less, so "redis" puts the redis pods above everything else in
 * the redis namespace. A term that only matches as scattered letters must keep
 * them close together, or it would match nearly every long name.
 */
function scoreTerm(resource: SearchableResource, term: string, kinds: readonly string[]): number {
  const name = resource.name.toLowerCase();
  const kind = resource.kind.toLowerCase();
  const namespace = resource.namespace?.toLowerCase() ?? "";

  if (name === term) return 100;
  if (name.startsWith(term)) return 70;

  const index = name.indexOf(term);

  if (index > 0 && wordBoundary.test(name[index - 1])) return 55;
  if (index > 0) return 40;

  if (resolveKind(term, kinds) === resource.kind) return 30;
  if (namespace === term) return 25;
  if (kind.startsWith(term)) return 15;
  if (namespace.startsWith(term)) return 12;
  if (kind.includes(term) || namespace.includes(term)) return 8;

  if (term.length >= 3) {
    const span = subsequenceSpan(name, term);

    if (span !== undefined && span <= term.length * 2) {
      return 4;
    }
  }

  return 0;
}

/** The length of the shortest stretch of `text` holding `term`'s letters in order. */
function subsequenceSpan(text: string, term: string): number | undefined {
  let best: number | undefined;

  for (let start = text.indexOf(term[0]); start !== -1; start = text.indexOf(term[0], start + 1)) {
    let position = start;

    for (let i = 1; i < term.length && position !== -1; i++) {
      position = text.indexOf(term[i], position + 1);
    }

    if (position === -1) {
      break;
    }

    const span = position - start + 1;

    if (best === undefined || span < best) {
      best = span;
    }
  }

  return best;
}

export interface SearchResult<T extends SearchableResource> {
  resource: T;
  score: number;
}

/**
 * The resources that match every term, best first; ties go to the shorter
 * name, then alphabetically. All of them are returned, so the palette can say
 * how many there are.
 */
export function searchResources<T extends SearchableResource>(
  resources: readonly T[],
  query: string,
  filters: readonly Filter[] = [],
): SearchResult<T>[] {
  const terms = searchTerms(query);
  const filtered = filters.length > 0 ? resources.filter((resource) => matchesFilters(resource, filters)) : resources;

  if (terms.length === 0) {
    // Nothing typed: the kinds opened most first, then by namespace and name.
    return filtered
      .map((resource) => ({ resource, score: 0 }))
      .sort(
        (a, b) =>
          kindRank(a.resource.kind) - kindRank(b.resource.kind) ||
          a.resource.kind.localeCompare(b.resource.kind) ||
          (a.resource.namespace ?? "").localeCompare(b.resource.namespace ?? "") ||
          a.resource.name.localeCompare(b.resource.name),
      );
  }

  const kinds = Array.from(new Set(resources.map((resource) => resource.kind)));
  const results: SearchResult<T>[] = [];

  for (const resource of filtered) {
    let score = 0;

    for (const term of terms) {
      const termScore = scoreTerm(resource, term, kinds);

      if (termScore === 0) {
        score = 0;
        break;
      }

      score += termScore;
    }

    if (score > 0) {
      results.push({ resource, score });
    }
  }

  return results.sort(
    (a, b) =>
      b.score - a.score ||
      a.resource.name.length - b.resource.name.length ||
      a.resource.name.localeCompare(b.resource.name) ||
      kindRank(a.resource.kind) - kindRank(b.resource.kind),
  );
}

/**
 * The order of kinds for resources of the same name: what is opened most
 * comes first, so "argocd-server" lists the Deployment and its pods before the
 * ClusterRole and the NetworkPolicy of that name.
 */
const kindOrder = [
  "Pod",
  "Deployment",
  "StatefulSet",
  "DaemonSet",
  "CronJob",
  "Job",
  "Service",
  "Ingress",
  "ConfigMap",
  "Secret",
  "PersistentVolumeClaim",
  "Namespace",
  "Node",
];

function kindRank(kind: string): number {
  const index = kindOrder.indexOf(kind);

  return index === -1 ? kindOrder.length : index;
}

/** The [start, end) ranges of `text` that contain one of the terms, merged, to highlight. */
export function matchRanges(text: string, terms: readonly string[]): Array<[number, number]> {
  const lower = text.toLowerCase();
  const ranges: Array<[number, number]> = [];

  for (const term of terms) {
    for (let index = lower.indexOf(term); index !== -1 && term; index = lower.indexOf(term, index + term.length)) {
      ranges.push([index, index + term.length]);
    }
  }

  ranges.sort((a, b) => a[0] - b[0]);

  const merged: Array<[number, number]> = [];

  for (const range of ranges) {
    const last = merged[merged.length - 1];

    if (last && range[0] <= last[1]) {
      last[1] = Math.max(last[1], range[1]);
    } else {
      merged.push([...range]);
    }
  }

  return merged;
}
