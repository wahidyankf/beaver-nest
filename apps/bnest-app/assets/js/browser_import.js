/** @type {SourceDefinition[]} */
const sourceDefinitions = [
  { storageArea: "sessionStorage", storageKey: "bnest.chat.v1" },
  { storageArea: "localStorage", storageKey: "bnest.sifat-allah.v1" },
  { storageArea: "localStorage", storageKey: "phx:theme" },
];

/** @typedef {{ storageArea: StorageArea, storageKey: string }} SourceDefinition */
/** @typedef {"sessionStorage" | "localStorage"} StorageArea */

/**
 * @param {StorageArea} area
 * @returns {Storage}
 */
const storage = (area) =>
  area === "sessionStorage"
    ? globalThis.window.sessionStorage
    : globalThis.window.localStorage;

/**
 * @param {SourceDefinition} source
 * @returns {{payload: string | null, present: boolean, storageArea: StorageArea, storageKey: string}}
 */
const readSource = ({ storageArea, storageKey }) => {
  try {
    const payload = storage(storageArea).getItem(storageKey);
    return { payload, present: payload !== null, storageArea, storageKey };
  } catch {
    return { payload: null, present: false, storageArea, storageKey };
  }
};

/** @param {string} key */
const removeAccepted = (key) => {
  const definition = sourceDefinitions.find(
    (source) => source.storageKey === key,
  );
  if (!definition) {
    return;
  }

  try {
    storage(definition.storageArea).removeItem(key);
  } catch {
    // The accepted server copy remains durable; the page will offer cleanup again.
  }
};

/** @type {import("phoenix_live_view").Hook} */
export const BrowserImport = {
  mounted() {
    void this.pushEvent("browser-sources", {
      sources: sourceDefinitions.map((source) => readSource(source)),
    });

    this.handleEvent("imports-accepted", ({ storageKeys }) => {
      if (!Array.isArray(storageKeys)) {
        return;
      }
      for (const key of storageKeys) {
        if (typeof key === "string") {
          removeAccepted(key);
        }
      }
    });
  },
};
