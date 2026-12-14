import type { DocumentCountry } from "./document-model.config";

/**
 * Almacén persistente de los ONNX de documentos.
 *
 * IndexedDB es el backend principal porque, a diferencia de Cache Storage,
 * también está disponible en contextos no seguros (HTTP). Guardar `Blob`
 * permite entregar el modelo al worker sin copiarlo en el hilo principal.
 * La caché antigua (`document-models-v1`) solo se usa para migrar.
 */

export type DocumentModelBackend = "idb" | "memory";

export interface StoredModelRecord {
  key: string;
  country: DocumentCountry;
  fileName: string;
  /** Hash esperado en el momento de guardar el modelo. */
  sha256: string | null;
  size: number;
  blob: Blob;
  url: string;
  savedAt: number;
}

export interface DocumentModelStore {
  readonly backend: DocumentModelBackend;
  read(key: string): Promise<StoredModelRecord | null>;
  /** Devuelve false si el navegador no pudo guardar (cuota, modo privado...). */
  write(record: StoredModelRecord): Promise<boolean>;
  remove(key: string): Promise<void>;
  /** Borra registros del país con una clave distinta (modelo anterior). */
  pruneCountry(country: DocumentCountry, validKey: string): Promise<void>;
  clear(): Promise<void>;
}

const DB_NAME = "noa-document-models";
const DB_VERSION = 1;
const STORE_NAME = "models";
const LEGACY_CACHE_NAME = "document-models-v1";
const MODEL_KEY_PREFIX = "model";

export const buildModelKey = (
  country: DocumentCountry,
  fileName: string,
  sha256: string | null | undefined,
  bytes: number | null | undefined
): string =>
  `${MODEL_KEY_PREFIX}:${country}:${fileName}:${sha256 ?? bytes ?? "unknown"}`;

const isStoredRecord = (value: unknown): value is StoredModelRecord => {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<StoredModelRecord>;
  return (
    typeof record.key === "string" &&
    typeof record.size === "number" &&
    typeof Blob !== "undefined" &&
    record.blob instanceof Blob
  );
};

const openDatabase = (): Promise<IDBDatabase | null> =>
  new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }

    let finished = false;
    const finish = (db: IDBDatabase | null) => {
      if (finished) return;
      finished = true;
      resolve(db);
    };

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        finish(db);
      };

      request.onerror = () => finish(null);
      request.onblocked = () => finish(null);
    } catch {
      // El navegador puede bloquear IndexedDB (modo privado, permisos...).
      finish(null);
    }
  });

const runRequest = <T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  execute: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T | null> =>
  new Promise((resolve) => {
    try {
      const transaction = db.transaction(STORE_NAME, mode);
      const request = execute(transaction.objectStore(STORE_NAME));
      let result: T | null = null;

      request.onsuccess = () => {
        result = request.result;
      };
      request.onerror = () => {
        result = null;
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => resolve(null);
      transaction.onabort = () => resolve(null);
    } catch {
      // Transacción no disponible: se trata como fallo de almacenamiento.
      resolve(null);
    }
  });

const deleteKeys = (db: IDBDatabase, keys: string[]): Promise<void> =>
  new Promise((resolve) => {
    try {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      keys.forEach((key) => store.delete(key));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
      transaction.onabort = () => resolve();
    } catch {
      // Si la transacción falla, la poda es opcional.
      resolve();
    }
  });

export const createIndexedDbStore = (): DocumentModelStore => {
  let databasePromise: Promise<IDBDatabase | null> | null = null;

  const getDatabase = (): Promise<IDBDatabase | null> => {
    if (!databasePromise) {
      databasePromise = openDatabase();
    }
    return databasePromise;
  };

  return {
    backend: "idb",

    async read(key: string): Promise<StoredModelRecord | null> {
      const db = await getDatabase();
      if (!db) return null;
      const value = await runRequest<StoredModelRecord | undefined>(
        db,
        "readonly",
        (store) =>
          store.get(key) as IDBRequest<StoredModelRecord | undefined>
      );
      return isStoredRecord(value) ? value : null;
    },

    async write(record: StoredModelRecord): Promise<boolean> {
      const db = await getDatabase();
      if (!db) return false;
      const result = await runRequest<IDBValidKey>(db, "readwrite", (store) =>
        store.put(record)
      );
      return result !== null;
    },

    async remove(key: string): Promise<void> {
      const db = await getDatabase();
      if (!db) return;
      await runRequest<undefined>(db, "readwrite", (store) =>
        store.delete(key)
      );
    },

    async pruneCountry(
      country: DocumentCountry,
      validKey: string
    ): Promise<void> {
      const db = await getDatabase();
      if (!db) return;

      const keys = await runRequest<IDBValidKey[]>(db, "readonly", (store) =>
        store.getAllKeys()
      );
      if (!keys) return;

      const prefix = `${MODEL_KEY_PREFIX}:${country}:`;
      const stale = keys
        .filter((key): key is string => typeof key === "string")
        .filter((key) => key.startsWith(prefix) && key !== validKey);

      if (stale.length > 0) {
        await deleteKeys(db, stale);
      }
    },

    async clear(): Promise<void> {
      const db = await getDatabase();
      if (!db) return;
      await runRequest<undefined>(db, "readwrite", (store) => store.clear());
    },
  };
};

export const createMemoryStore = (): DocumentModelStore => {
  const records = new Map<string, StoredModelRecord>();

  return {
    backend: "memory",

    async read(key: string): Promise<StoredModelRecord | null> {
      return records.get(key) ?? null;
    },

    async write(record: StoredModelRecord): Promise<boolean> {
      records.set(record.key, record);
      return true;
    },

    async remove(key: string): Promise<void> {
      records.delete(key);
    },

    async pruneCountry(
      country: DocumentCountry,
      validKey: string
    ): Promise<void> {
      records.forEach((record, key) => {
        if (record.country === country && key !== validKey) {
          records.delete(key);
        }
      });
    },

    async clear(): Promise<void> {
      records.clear();
    },
  };
};

let storeInstance: DocumentModelStore | null = null;

export const getDocumentModelStore = (): DocumentModelStore => {
  if (!storeInstance) {
    storeInstance =
      typeof indexedDB !== "undefined"
        ? createIndexedDbStore()
        : createMemoryStore();
  }
  return storeInstance;
};

/** Solo para pruebas: vuelve a resolver el backend en la siguiente llamada. */
export const __resetDocumentModelStoreForTests = (): void => {
  storeInstance = null;
};

/**
 * Migra una entrada de la caché antigua de Cache Storage al store actual.
 * Se borra después de leerla para no duplicar ~80 MB.
 */
export const readLegacyCachedModel = async (
  url: string
): Promise<Blob | null> => {
  if (typeof caches === "undefined") return null;
  try {
    if (!(await caches.has(LEGACY_CACHE_NAME))) return null;

    const cache = await caches.open(LEGACY_CACHE_NAME);
    const response = await cache.match(url);
    if (!response) return null;

    const blob = await response.blob();
    await cache.delete(url);

    const remaining = await cache.keys();
    if (remaining.length === 0) {
      await caches.delete(LEGACY_CACHE_NAME);
    }

    return blob.size > 0 ? blob : null;
  } catch {
    // La caché antigua es opcional.
    return null;
  }
};

/** Pide almacenamiento persistente para reducir el riesgo de desalojo. */
export const requestPersistentStorage = async (): Promise<boolean | null> => {
  try {
    if (typeof navigator === "undefined" || !navigator.storage) return null;
    const storage = navigator.storage;

    if (
      typeof storage.persisted === "function" &&
      (await storage.persisted())
    ) {
      return true;
    }
    if (typeof storage.persist !== "function") return null;
    return await storage.persist();
  } catch {
    return null;
  }
};

export interface StorageEstimateInfo {
  usage: number;
  quota: number;
}

export const estimateStorage = async (): Promise<StorageEstimateInfo | null> => {
  try {
    if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
      return null;
    }
    const estimate = await navigator.storage.estimate();
    const quota = estimate.quota ?? 0;
    if (quota <= 0) return null;
    return { usage: estimate.usage ?? 0, quota };
  } catch {
    return null;
  }
};

export const clearStoredDocumentModels = async (): Promise<void> => {
  await getDocumentModelStore().clear();
  try {
    if (
      typeof caches !== "undefined" &&
      (await caches.has(LEGACY_CACHE_NAME))
    ) {
      await caches.delete(LEGACY_CACHE_NAME);
    }
  } catch {
    // La caché antigua es opcional.
  }
};
