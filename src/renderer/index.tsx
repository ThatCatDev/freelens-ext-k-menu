/**
 * Copyright (c) Freelens Authors. All rights reserved.
 * Licensed under MIT License. See LICENSE in root directory for more information.
 */

import { Renderer } from "@freelensapp/extensions";
import { KMenuPreferencesStore } from "../common/store";
import { withPreferenceErrorBoundary } from "./components/error-boundary";
import { KMenuPalette } from "./components/k-menu-palette";
import { KMenuPreferenceHint, KMenuPreferenceInput } from "./preferences/k-menu-preference";
import { K8sResourceService } from "./services/k8s-resource-service";
import { LogsService } from "./services/logs-service";
import { NavigationService } from "./services/navigation-service";
import { matchesShortcut } from "./shortcut";

export default class KMenuRenderer extends Renderer.LensExtension {
  private kMenuPalette: KMenuPalette | null = null;

  // Aborted on deactivation, which removes every listener this instance added.
  // Freelens v2 unloads and loads extensions without a restart.
  private lifetime = new AbortController();

  async onActivate() {
    console.log("[K-MENU] Extension activating...");
    this.lifetime = new AbortController();
    KMenuPreferencesStore.getInstanceOrCreate().loadExtension(this);

    // Initialize K-Menu palette
    this.initKMenu();
  }

  async onDeactivate() {
    console.log("[K-MENU] Extension deactivating...");
    this.lifetime.abort();
    KMenuPreferencesStore.resetInstance();
    if (this.kMenuPalette) {
      this.kMenuPalette.destroy();
      this.kMenuPalette = null;
    }
  }

  private initKMenu() {
    console.log("[K-MENU] Initializing K-Menu palette...");

    // Wait for DOM to be ready
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => this.initKMenu(), {
        once: true,
        signal: this.lifetime.signal,
      });
      return;
    }

    // If in iframe, set up a keyboard listener that forwards to parent
    if (window.self !== window.top) {
      console.log("[K-MENU] Running in iframe - setting up keyboard forwarder");
      this.setupIframeKeyboardForwarder();
      return;
    }

    console.log("[K-MENU] Running in main window - creating K-Menu instance");

    try {
      // Create the K-Menu palette instance (only in main window)
      this.kMenuPalette = new KMenuPalette();
      console.log("[K-MENU] K-Menu palette initialized successfully in main window");
    } catch (err) {
      console.error("[K-MENU] Error initializing K-Menu:", err);
    }
  }

  private setupIframeKeyboardForwarder() {
    // In iframes, listen for the keyboard shortcut and forward to parent
    const { signal } = this.lifetime;

    document.addEventListener(
      "keydown",
      (event: KeyboardEvent) => {
        const preferences = KMenuPreferencesStore.getInstanceOrCreate<KMenuPreferencesStore>();

        if (!preferences.enabled) {
          return;
        }

        // Check if this matches the K-Menu shortcut
        const shortcut = preferences.keyboardShortcut || "Cmd+K";
        if (matchesShortcut(event, shortcut)) {
          console.log("[K-MENU] Keyboard shortcut detected in iframe, forwarding to parent");
          event.preventDefault();
          event.stopPropagation();

          // Extract cluster ID from current hostname
          const hostname = window.location.hostname;
          const match = hostname.match(/^([a-f0-9]+)\.renderer\.freelens\.app$/);
          const clusterId = match ? match[1] : null;

          // Send message to parent window to toggle K-Menu with cluster ID
          window.parent.postMessage(
            {
              type: "k-menu-toggle",
              clusterId: clusterId,
            },
            "*",
          );
        }
      },
      { signal },
    );

    // Listen for resource requests from parent window
    window.addEventListener(
      "message",
      async (event: MessageEvent) => {
        // Only the Freelens window that hosts this cluster frame may ask it to
        // list, delete or open resources.
        if (event.source !== window.parent) {
          return;
        }

        // Handle get resources request
        if (event.data?.type === "k-menu-get-resources") {
          console.log("[K-MENU-IFRAME] Received resource request from parent");

          try {
            // Fetch resources from stores (which ARE available in cluster iframe)
            const resources = await K8sResourceService.getAllResources();

            console.log(`[K-MENU-IFRAME] Sending ${resources.length} resources back to parent`);

            // Send resources back to parent
            event.source?.postMessage(
              {
                type: "k-menu-resources-response",
                requestId: event.data.requestId,
                resources: resources,
              },
              { targetOrigin: "*" } as any,
            );
          } catch (err) {
            console.error("[K-MENU-IFRAME] Error fetching resources:", err);

            // Send error back to parent
            event.source?.postMessage(
              {
                type: "k-menu-resources-response",
                requestId: event.data.requestId,
                error: String(err),
              },
              { targetOrigin: "*" } as any,
            );
          }
          return;
        }

        // Handle delete resource request
        if (event.data?.type === "k-menu-delete-resource") {
          console.log("[K-MENU-IFRAME] Received delete request from parent");

          try {
            // Delete the resource
            await K8sResourceService.deleteResource(event.data.resource);

            console.log("[K-MENU-IFRAME] Resource deleted successfully");

            // Send success response back to parent
            event.source?.postMessage(
              {
                type: "k-menu-delete-response",
                requestId: event.data.requestId,
              },
              { targetOrigin: "*" } as any,
            );
          } catch (err) {
            console.error("[K-MENU-IFRAME] Error deleting resource:", err);

            // Send error back to parent
            event.source?.postMessage(
              {
                type: "k-menu-delete-response",
                requestId: event.data.requestId,
                error: String(err),
              },
              { targetOrigin: "*" } as any,
            );
          }
          return;
        }

        // Handle navigate to resource request
        if (event.data?.type === "k-menu-navigate-to-resource") {
          console.log("[K-MENU-IFRAME] Received navigation request from parent:", event.data.resource);

          try {
            // Navigate to the resource (this happens in the iframe where navigation works)
            NavigationService.navigateToResource(event.data.clusterId, event.data.resource);

            console.log("[K-MENU-IFRAME] Navigation completed");
          } catch (err) {
            console.error("[K-MENU-IFRAME] Error navigating to resource:", err);
          }
          return;
        }

        // Handle open logs request
        if (event.data?.type === "k-menu-open-logs") {
          console.log("[K-MENU-IFRAME] Received logs request from parent:", event.data.resource);

          try {
            // Open logs in the iframe where the log APIs work
            await LogsService.openPodLogs(event.data.resource);

            console.log("[K-MENU-IFRAME] Logs opened successfully");

            // Send success response back to parent
            event.source?.postMessage(
              {
                type: "k-menu-logs-response",
                requestId: event.data.requestId,
              },
              { targetOrigin: "*" } as any,
            );
          } catch (err) {
            console.error("[K-MENU-IFRAME] Error opening logs:", err);

            // Send error back to parent
            event.source?.postMessage(
              {
                type: "k-menu-logs-response",
                requestId: event.data.requestId,
                error: String(err),
              },
              { targetOrigin: "*" } as any,
            );
          }
          return;
        }
      },
      { signal },
    );

    console.log("[K-MENU] Iframe keyboard forwarder and resource handler set up");
  }

  appPreferences: Renderer.LensExtension["appPreferences"] = [
    {
      title: "K-Menu",
      components: {
        Input: () => <KMenuPreferenceInput />,
        Hint: () => <KMenuPreferenceHint />,
      },
    },
  ].map((registration) => withPreferenceErrorBoundary(this, registration));
}
