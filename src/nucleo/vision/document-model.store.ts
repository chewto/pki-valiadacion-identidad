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

let lastStorageError: string | null = null;

/** Último error de almacenamiento, para diagnóstico en la página de pruebas. */
export const getLastDocumentModelStorageError = (): string | null =>
  lastStorageError;

const describeStorageError = (error: unknown): string => {
  if (error instanceof Error) {
    return error.name && error.name !== "Error"
      ? `${error.name}: ${error.message}`
      : error.message;
  }
  return "Error desconocido al acceder a IndexedDB.";
};

const isClosedConnectionError = (error: unknown): boolean => {
  const name =
    typeof error === "object" && error !== null
      ? (error as { name?: string }).name
      : undefined;
  return (
    name === "InvalidStateError" ||
    name === "DatabaseClosedError" ||
    name === "NotFoundError"
  );
};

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

const openDatabase = (
  onInvalidate: () => void
): Promise<IDBDatabase | null> =>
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
        // Si otra pestaña actualiza o el navegador borra los datos del sitio,
        // la conexión se cierra: se invalida para reabrirla en la próxima
        // operación en lugar de quedarse con una conexión muerta.
        db.onversionchange = () => {
          db.close();
          onInvalidate();
        };
        db.onclose = () => {
          onInvalidate();
        };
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
): Promise<T> =>
  new Promise((resolve, reject) => {
    try {
      const transaction = db.transaction(STORE_NAME, mode);
      const request = execute(transaction.objectStore(STORE_NAME));
      let result!: T;

      request.onsuccess = () => {
        result = request.result;
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () =>
        reject(
          transaction.error ?? new Error("No se pudo completar la transacción.")
        );
      transaction.onabort = () =>
        reject(
          transaction.error ?? new Error("La transacción fue cancelada.")
        );
    } catch (error) {
      reject(error);
    }
  });

const deleteKeys = (db: IDBDatabase, keys: string[]): Promise<void> =>
  new Promise((resolve, reject) => {
    try {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      keys.forEach((key) => store.delete(key));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () =>
        reject(
          transaction.error ?? new Error("No se pudo completar la limpieza.")
        );
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("La limpieza fue cancelada."));
    } catch (error) {
      reject(error);
    }
  });

export const createIndexedDbStore = (): DocumentModelStore => {
  let databasePromise: Promise<IDBDatabase | null> | null = null;

  const invalidate = (): void => {
    databasePromise = null;
  };

  const getDatabase = (): Promise<IDBDatabase | null> => {
    if (!databasePromise) {
      const current = openDatabase(invalidate);
      databasePromise = current;
      // Un fallo transitorio (por ejemplo, una actualización bloqueada por
      // otra pestaña) no debe condenar el almacenamiento para el resto de la
      // página: se reintenta en la siguiente operación.
      void current.then((db) => {
        if (!db && databasePromise === current) {
          databasePromise = null;
        }
      });
    }
    return databasePromise;
  };

  const run = async <T>(
    operation: (db: IDBDatabase) => Promise<T>
  ): Promise<T | null> => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const db = await getDatabase();
      if (!db) {
        lastStorageError = "IndexedDB no está disponible en este navegador.";
        return null;
      }

      try {
        return await operation(db);
      } catch (error) {
        lastStorageError = describeStorageError(error);
        invalidate();
        try {
          db.close();
        } catch {
          // La conexión ya estaba cerrada.
        }
        // Si la conexión murió (por ejemplo, al borrar los datos del sitio),
        // se reintenta una vez con una conexión nueva.
        if (!isClosedConnectionError(error)) {
          return null;
        }
      }
    }
    return null;
  };

  return {
    backend: "idb",

    async read(key: string): Promise<StoredModelRecord | null> {
      const value = await run((db) =>
        runRequest<StoredModelRecord | undefined>(db, "readonly", (store) =>
          store.get(key) as IDBRequest<StoredModelRecord | undefined>
        )
      );
      return isStoredRecord(value) ? value : null;
    },

    async write(record: StoredModelRecord): Promise<boolean> {
      const result = await run(async (db) => {
        await runRequest<IDBValidKey>(db, "readwrite", (store) =>
          store.put(record)
        );
        return true;
      });

      if (result === true) {
        lastStorageError = null;
      }
      return result === true;
    },

    async remove(key: string): Promise<void> {
      await run((db) =>
        runRequest<undefined>(db, "readwrite", (store) => store.delete(key))
      );
    },

    async pruneCountry(
      country: DocumentCountry,
      validKey: string
    ): Promise<void> {
      await run(async (db) => {
        const keys = await runRequest<IDBValidKey[]>(
          db,
          "readonly",
          (store) => store.getAllKeys()
        );

        const prefix = `${MODEL_KEY_PREFIX}:${country}:`;
        const stale = keys
          .filter((key): key is string => typeof key === "string")
          .filter((key) => key.startsWith(prefix) && key !== validKey);

        if (stale.length > 0) {
          await deleteKeys(db, stale);
        }
        return undefined;
      });
    },

    async clear(): Promise<void> {
      await run((db) =>
        runRequest<undefined>(db, "readwrite", (store) => store.clear())
      );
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
