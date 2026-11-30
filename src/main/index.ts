import { Main } from "@freelensapp/extensions";
import { KMenuPreferencesStore } from "../common/store";
import { StoreLoaderService } from "./services/store-loader";

export default class KMenuMain extends Main.LensExtension {
  async onActivate() {
    await StoreLoaderService.loadStores(this);
  }

  async onDeactivate() {
    // A reload of the extension creates the store again.
    KMenuPreferencesStore.resetInstance();
  }
}
