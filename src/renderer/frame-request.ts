/**
 * The root window asks a cluster frame to list, open, delete or show logs,
 * because a cluster's stores only exist in its frame. Each request carries an
 * id, and the frame answers with `<type>-response` and the same id.
 */

export const frameRequestTypes = {
  list: "k-menu-get-resources",
  navigate: "k-menu-navigate-to-resource",
  delete: "k-menu-delete-resource",
  logs: "k-menu-open-logs",
} as const;

export type FrameRequestType = (typeof frameRequestTypes)[keyof typeof frameRequestTypes];

export function responseType(type: FrameRequestType): string {
  // Kept from the first protocol, so a cluster frame that still runs an older
  // build of the extension answers too.
  switch (type) {
    case frameRequestTypes.list:
      return "k-menu-resources-response";
    case frameRequestTypes.delete:
      return "k-menu-delete-response";
    case frameRequestTypes.logs:
      return "k-menu-logs-response";
    case frameRequestTypes.navigate:
      return "k-menu-navigate-response";
  }
}

export function requestFromFrame<T = unknown>(
  frame: Window,
  type: FrameRequestType,
  payload: Record<string, unknown>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const requestId = Math.random().toString(36).slice(2);
    const expected = responseType(type);

    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame || event.data?.type !== expected || event.data?.requestId !== requestId) {
        return;
      }

      cleanup();

      if (event.data.error) {
        reject(new Error(String(event.data.error).replace(/^Error: /, "")));
      } else {
        resolve(event.data as T);
      }
    };

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(timeoutMessage));
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
    };

    window.addEventListener("message", onMessage);
    frame.postMessage({ type, requestId, ...payload }, "*");
  });
}
