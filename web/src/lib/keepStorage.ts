/**
 * Ask the browser not to clear this device's storage when space runs low.
 *
 * Unsynced bills live only here. Without this the browser may drop them; with
 * it, only a person clearing site data can. The browser decides, and a refusal
 * changes nothing, so nobody is asked and nothing is shown.
 */
export async function keepStorage(): Promise<boolean> {
  try {
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false; // An old browser, or a page not served over HTTPS.
  }
}
