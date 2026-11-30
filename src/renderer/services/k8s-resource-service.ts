import { Renderer } from "@freelensapp/extensions";

export interface K8sResource {
  kind: string;
  name: string;
  namespace?: string;
  uid: string;
  apiVersion: string;
  /** The API path of the object, as the host computes it, for opening its details. */
  selfLink?: string;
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

/**
 * Service for managing K8s resources in the renderer process
 * Uses Renderer.K8sApi directly instead of IPC
 */
export class K8sResourceService {
  /**
   * Fetch the resources of every store of the cluster. Only call this in a
   * cluster frame, where the stores exist.
   *
   * The stores are listed in parallel, each with its own time limit, so one
   * slow or failing API (an aggregated API that is down, say) costs at most
   * that limit instead of holding up the rest. `api.list()` without a
   * namespace lists all namespaces, whatever the namespace filter of the UI.
   */
  static async getAllResources(): Promise<K8sResource[]> {
    const K8sApi = (Renderer as any).K8sApi;

    if (!K8sApi) {
      console.warn("[K-MENU-SERVICE] K8sApi not available");
      return [];
    }

    const storeKeys = Object.keys(K8sApi).filter((key) => key.endsWith("Store") && !excludedStores.has(key));
    const startedAt = Date.now();

    const lists = await Promise.allSettled(
      storeKeys.map(async (storeKey) => {
        let store: any;

        try {
          store = K8sApi[storeKey];
        } catch {
          // Not available in this frame.
          return [];
        }

        if (!store?.api || typeof store.api.list !== "function") {
          return [];
        }

        try {
          const items = await withTimeout<any[]>(store.api.list(), storeTimeoutMs, storeKey);

          return (Array.isArray(items) ? items : []).map((item) => toResource(item, store));
        } catch (error) {
          // Fall back to what the store already has loaded, if anything.
          if (Array.isArray(store.items) && store.items.length > 0) {
            return store.items.map((item: any) => toResource(item, store));
          }

          throw error;
        }
      }),
    );

    const resources: K8sResource[] = [];
    let failed = 0;

    lists.forEach((result, index) => {
      if (result.status === "fulfilled") {
        for (const resource of result.value) {
          if (resource) {
            resources.push(resource);
          }
        }
      } else {
        failed++;
        console.warn(`[K-MENU-SERVICE] Could not list ${storeKeys[index]}:`, result.reason);
      }
    });

    console.log(
      `[K-MENU] Fetched ${resources.length} resources from ${storeKeys.length - failed} stores in ${Date.now() - startedAt} ms (${failed} failed)`,
    );

    if (resources.length === 0 && failed > 0) {
      throw new Error(`Could not list any resources (${failed} of ${storeKeys.length} stores failed)`);
    }

    return resources;
  }

  /**
   * Delete a K8s resource
   */
  static async deleteResource(resource: K8sResource): Promise<void> {
    const K8sApi = (Renderer as any).K8sApi;

    if (!K8sApi) {
      console.error("[K-MENU] K8sApi not available");
      throw new Error("K8sApi not available");
    }

    const store = findStoreForKind(K8sApi, resource.kind, resource.apiVersion);

    if (!store || !store.api) {
      console.error(`[K-MENU] Store not found for kind: ${resource.kind}`);
      throw new Error(`Store not found for ${resource.kind}`);
    }

    console.log(`[K-MENU] Deleting resource:`, resource);
    await store.api.delete({
      name: resource.name,
      namespace: resource.namespace,
    });

    console.log(`[K-MENU] Successfully deleted resource`);
  }
}
