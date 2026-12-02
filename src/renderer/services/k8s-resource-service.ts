import { Renderer } from "@freelensapp/extensions";

export interface K8sResource {
  kind: string;
  name: string;
  namespace?: string;
  uid: string;
  apiVersion: string;
  /** The API path of the object, as the host computes it, for opening its details. */
  selfLink?: string;
  /** The node a pod runs on, for the `node:` filter. */
  nodeName?: string;
}

// Export as KubeResource for backwards compatibility
export type KubeResource = K8sResource;

/**
 * Stores left out of the search. Events are by far the largest list on a busy
 * cluster (thousands of short-lived objects) and slow every refresh down, while
 * nobody looks for one by name.
 */
const excludedStores = new Set(["eventStore"]);

/** How long one store may take to list before it is skipped. */
const storeTimeoutMs = 8000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function toResource(item: any, store: any): K8sResource | undefined {
  if (!item?.metadata) {
    return undefined;
  }

  let selfLink: string | undefined;

  try {
    selfLink = item.selfLink || undefined;
  } catch {
    // Not every object can compute one.
  }

  return {
    kind: item.kind || store.api?.kind || "Unknown",
    name: item.getName ? item.getName() : item.metadata.name,
    namespace: (item.getNs ? item.getNs() : item.metadata.namespace) || undefined,
    uid: item.getId ? item.getId() : item.metadata.uid,
    apiVersion: item.apiVersion || store.api?.apiVersionWithGroup || "",
    selfLink,
    nodeName: typeof item.spec?.nodeName === "string" ? item.spec.nodeName : undefined,
  };
}

/**
 * The store whose API serves `kind`, preferring the one of the same API
 * version. Store names do not follow the kind ("podsStore", "configMapStore",
 * "pvcStore"), so they are matched by their API's kind instead.
 */
export function findStoreForKind(K8sApi: Record<string, any>, kind: string, apiVersion?: string): any {
  let fallback: any;

  for (const key of Object.keys(K8sApi)) {
    if (!key.endsWith("Store")) continue;

    let store: any;

    try {
      store = K8sApi[key];
    } catch {
      continue;
    }

    if (store?.api?.kind !== kind) continue;
    if (!apiVersion || store.api.apiVersionWithGroup === apiVersion) return store;
    fallback ??= store;
  }

  return fallback;
}

/** How many lists run at once; a cluster can have well over a hundred CRDs. */
const listConcurrency = 16;

/** Runs `task` over `items` with at most `limit` running at once, settling each like `Promise.allSettled`. */
export async function settleWithLimit<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;

  const worker = async () => {
    while (next < items.length) {
      const index = next++;

      try {
        results[index] = { status: "fulfilled", value: await task(items[index]) };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));

  return results;
}

/** Something to list: a built-in store, or the API of a custom resource. */
interface ListSource {
  label: string;
  api: any;
  /** Its store, whose loaded items stand in when the list fails. */
  store?: any;
}

function builtInSources(K8sApi: Record<string, any>): ListSource[] {
  const sources: ListSource[] = [];

  for (const key of Object.keys(K8sApi)) {
    if (!key.endsWith("Store") || excludedStores.has(key)) continue;

    let store: any;

    try {
      store = K8sApi[key];
    } catch {
      continue; // Not available in this frame.
    }

    if (store?.api && typeof store.api.list === "function") {
      sources.push({ label: key, api: store.api, store });
    }
  }

  return sources;
}

/**
 * The APIs of the custom resources, one per CRD, at its preferred version.
 * Freelens registers one with its `apiManager` for every CRD it knows; one it
 * has not registered yet is made here.
 */
async function customResourceSources(K8sApi: Record<string, any>): Promise<ListSource[]> {
  const crdApi = K8sApi.crdStore?.api;

  if (!crdApi) return [];

  const crds = await withTimeout<any[]>(crdApi.list(), storeTimeoutMs, "crdStore");
  const sources: ListSource[] = [];

  for (const crd of Array.isArray(crds) ? crds : []) {
    try {
      const apiBase: string = crd.getResourceApiBase();
      const kind: string = crd.getResourceKind();
      const api =
        K8sApi.apiManager?.getApi?.(apiBase) ??
        new K8sApi.KubeApi({
          objectConstructor: K8sApi.KubeObject,
          apiBase,
          kind,
          isNamespaced: crd.isNamespaced(),
        });

      if (api && typeof api.list === "function") {
        sources.push({ label: `${kind} (${apiBase})`, api });
      }
    } catch (error) {
      console.warn("[K-MENU-SERVICE] Skipping a custom resource definition:", error);
    }
  }

  return sources;
}

/**
 * Service for managing K8s resources in the renderer process
 * Uses Renderer.K8sApi directly instead of IPC
 */
export class K8sResourceService {
  /**
   * The resources of the cluster: those of every built-in store, and the
   * custom resources of every CRD. Only call this in a cluster frame, where the
   * stores exist.
   *
   * Each list has its own time limit and a few run at once, so one slow or
   * failing API (an aggregated API that is down, say) costs at most that limit
   * instead of holding up the rest. `api.list()` without a namespace lists all
   * namespaces, whatever the namespace filter of the UI.
   */
  static async getAllResources(): Promise<K8sResource[]> {
    const K8sApi = (Renderer as any).K8sApi;

    if (!K8sApi) {
      console.warn("[K-MENU-SERVICE] K8sApi not available");
      return [];
    }

    const startedAt = Date.now();
    let custom: ListSource[] = [];

    try {
      custom = await customResourceSources(K8sApi);
    } catch (error) {
      // Without the CRDs, the built-in kinds are still worth searching.
      console.warn("[K-MENU-SERVICE] Could not list the custom resource definitions:", error);
    }

    const sources = [...builtInSources(K8sApi), ...custom];
    const lists = await settleWithLimit(sources, listConcurrency, async (source) => {
      try {
        const items = await withTimeout<any[]>(source.api.list(), storeTimeoutMs, source.label);

        return (Array.isArray(items) ? items : []).map((item) => toResource(item, source));
      } catch (error) {
        // Fall back to what the store already has loaded, if anything.
        if (Array.isArray(source.store?.items) && source.store.items.length > 0) {
          return source.store.items.map((item: any) => toResource(item, source));
        }

        throw error;
      }
    });

    const resources: K8sResource[] = [];
    const seen = new Set<string>();
    let failed = 0;

    lists.forEach((result, index) => {
      if (result.status === "rejected") {
        failed++;
        console.warn(`[K-MENU-SERVICE] Could not list ${sources[index].label}:`, result.reason);
        return;
      }

      for (const resource of result.value) {
        // A kind served under two API versions would come twice otherwise.
        if (resource && !(resource.uid && seen.has(resource.uid))) {
          if (resource.uid) seen.add(resource.uid);
          resources.push(resource);
        }
      }
    });

    console.log(
      `[K-MENU] Fetched ${resources.length} resources from ${sources.length - failed} of ${sources.length} lists (${custom.length} custom) in ${Date.now() - startedAt} ms`,
    );

    if (resources.length === 0 && failed > 0) {
      throw new Error(`Could not list any resources (${failed} of ${sources.length} lists failed)`);
    }

    return resources;
  }

  /**
   * Delete a resource, built-in or custom.
   */
  static async deleteResource(resource: K8sResource): Promise<void> {
    const K8sApi = (Renderer as any).K8sApi;

    if (!K8sApi) {
      throw new Error("K8sApi not available");
    }

    const api =
      findStoreForKind(K8sApi, resource.kind, resource.apiVersion)?.api ??
      K8sApi.apiManager?.getApiByKind?.(resource.kind, resource.apiVersion);

    if (!api) {
      throw new Error(`No API found for ${resource.kind} ${resource.apiVersion}`);
    }

    await api.delete({
      name: resource.name,
      namespace: resource.namespace,
    });
  }
}
