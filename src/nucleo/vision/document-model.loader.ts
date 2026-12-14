import {
  DOCUMENT_MODEL_MANIFEST_URL,
  FALLBACK_LABELS,
  FALLBACK_MODEL_BYTES,
  FALLBACK_MODEL_SHA256,
  getCountryModelFile,
  getModelUrl,
  type DocumentCountry,
} from "./document-model.config";
import {
  buildModelKey,
  getDocumentModelStore,
  readLegacyCachedModel,
  requestPersistentStorage,
  type DocumentModelBackend,
  type DocumentModelStore,
  type StoredModelRecord,
} from "./document-model.store";

export interface DocumentModelManifestEntry {
  sha256?: string;
  bytes?: number;
  nc?: number;
  names?: Record<string, string>;
  input?: { shape?: number[] };
  output?: { shape?: number[] };
}

interface DocumentModelManifest {
  models?: Record<string, DocumentModelManifestEntry>;
}

export type DocumentModelSource = "disk" | "network";

export interface LoadedDocumentModel {
  country: DocumentCountry;
  fileName: string;
  labels: readonly string[];
  inputSize: number;
  /**
   * El modelo se entrega como `Blob` para no copiar ~80 MB en el hilo
   * principal: el worker lo convierte a `ArrayBuffer` una sola vez.
   */
  modelBlob: Blob;
  sha256: string | null;
  source: DocumentModelSource;
  persisted: boolean;
  backend: DocumentModelBackend;
}

export interface LoadModelOptions {
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
  /** Inyectable en pruebas. */
  store?: DocumentModelStore;
}

let manifestPromise: Promise<DocumentModelManifest | null> | null = null;
const legacyAttemptedUrls = new Set<string>();

const labelsFromNames = (
  names: Record<string, string> | undefined
): string[] | null => {
  if (!names) return null;
  const entries = Object.entries(names)
    .map(([key, value]) => [Number(key), value] as const)
    .filter(([key, value]) => Number.isInteger(key) && typeof value === "string")
    .sort((a, b) => a[0] - b[0]);

  if (entries.length === 0) return null;
  const labels = entries.map(([, value]) => value);
  return labels.every((value) => value.length > 0) ? labels : null;
};

const fetchManifest = async (): Promise<DocumentModelManifest | null> => {
  if (!DOCUMENT_MODEL_MANIFEST_URL) {
    return null;
  }

  if (!manifestPromise) {
    manifestPromise = fetch(DOCUMENT_MODEL_MANIFEST_URL, {
      mode: "cors",
    })
      .then(async (response) => {
        if (!response.ok) return null;
        return (await response.json()) as DocumentModelManifest;
      })
      .catch(() => null);
  }

  return manifestPromise;
};

const toHex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");

const blobToArrayBuffer = (blob: Blob): Promise<ArrayBuffer> => {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    if (typeof FileReader === "undefined") {
      reject(new Error("El navegador no puede leer el modelo descargado."));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error("No se pudo leer el modelo descargado."));
      }
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error("No se pudo leer el modelo descargado."));
    reader.readAsArrayBuffer(blob);
  });
};

const sha256 = async (blob: Blob): Promise<string | null> => {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  try {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      await blobToArrayBuffer(blob)
    );
    return toHex(digest);
  } catch {
    return null;
  }
};

const fetchModelBlob = async (
  url: string,
  options: LoadModelOptions
): Promise<Blob> => {
  const response = await fetch(url, {
    mode: "cors",
    signal: options.signal,
  });

  if (!response.ok) {
    const reason =
      response.status === 401 || response.status === 403
        ? "El repositorio de modelos no es público."
        : `No se pudo descargar el modelo (HTTP ${response.status}).`;
    throw new Error(reason);
  }

  const total = Number(response.headers.get("content-length") ?? 0);

  if (!response.body) {
    const blob = await response.blob();
    options.onProgress?.(1);
    return blob;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      if (total > 0) {
        options.onProgress?.(Math.min(1, received / total));
      }
    }
  }

  options.onProgress?.(1);

  // `Blob` evita el `Uint8Array` combinado + `buffer.slice()` de la versión
  // anterior y permite enviarlo al worker sin transferencia.
  const blob = new Blob(chunks);
  chunks.length = 0;
  return blob;
};

const readLegacyBlobOnce = async (url: string): Promise<Blob | null> => {
  if (legacyAttemptedUrls.has(url)) return null;
  legacyAttemptedUrls.add(url);
  return readLegacyCachedModel(url);
};

const resolveInputSize = (
  entry: DocumentModelManifestEntry | undefined
): number => {
  const shape = entry?.input?.shape;
  const height = shape?.[2];
  return typeof height === "number" && height > 0 ? height : 640;
};

const resolveLabels = (
  country: DocumentCountry,
  entry: DocumentModelManifestEntry | undefined
): readonly string[] => {
  const fromManifest = labelsFromNames(entry?.names);
  if (fromManifest) {
    const outputChannels = entry?.output?.shape?.[1];
    if (
      typeof outputChannels !== "number" ||
      outputChannels === fromManifest.length + 4
    ) {
      return fromManifest;
    }
  }
  return FALLBACK_LABELS[country];
};

const buildLoadedModel = (
  config: { country: DocumentCountry; fileName: string },
  entry: DocumentModelManifestEntry,
  blob: Blob,
  source: DocumentModelSource,
  persisted: boolean,
  hash: string | null,
  backend: DocumentModelBackend
): LoadedDocumentModel => ({
  country: config.country,
  fileName: config.fileName,
  labels: resolveLabels(config.country, entry),
  inputSize: resolveInputSize(entry),
  modelBlob: blob,
  sha256: hash,
  source,
  persisted,
  backend,
});

const buildRecord = (
  config: { country: DocumentCountry; fileName: string },
  key: string,
  blob: Blob,
  hash: string | null,
  url: string
): StoredModelRecord => ({
  key,
  country: config.country,
  fileName: config.fileName,
  sha256: hash,
  size: blob.size,
  blob,
  url,
  savedAt: Date.now(),
});

export const loadDocumentModel = async (
  country: string,
  options: LoadModelOptions = {}
): Promise<LoadedDocumentModel> => {
  const config = getCountryModelFile(country);
  if (!config) {
    throw new Error(`No hay modelo configurado para el país ${country}.`);
  }

  const store = options.store ?? getDocumentModelStore();
  const manifest = await fetchManifest();
  const manifestEntry = manifest?.models?.[config.fileName];
  const entry: DocumentModelManifestEntry = manifestEntry ?? {
    sha256: FALLBACK_MODEL_SHA256[config.fileName],
    bytes: FALLBACK_MODEL_BYTES[config.fileName],
  };

  const configuredUrl = getModelUrl(country);
  if (!configuredUrl) {
    throw new Error(`No hay URL de modelo configurada para ${country}.`);
  }

  const modelUrl = new URL(
    configuredUrl,
    typeof window !== "undefined" ? window.location.href : "http://localhost/"
  ).toString();

  const expectedSha =
    typeof entry.sha256 === "string" ? entry.sha256.toLowerCase() : null;
  const expectedBytes =
    typeof entry.bytes === "number" && entry.bytes > 0 ? entry.bytes : null;
  const key = buildModelKey(
    config.country,
    config.fileName,
    expectedSha,
    expectedBytes
  );
  const verifyNetwork = import.meta.env.VITE_DOCUMENT_MODEL_VERIFY_HASH !== "false";
  const verifyCached = import.meta.env.VITE_DOCUMENT_MODEL_VERIFY_CACHED_HASH === "true";

  const stored = await store.read(key);
  if (stored) {
    const sizeMatches =
      expectedBytes === null || stored.size === expectedBytes;
    const hashMatches =
      expectedSha === null || stored.sha256 === expectedSha;

    if (sizeMatches && hashMatches) {
      const cachedHash =
        verifyCached && expectedSha
          ? await sha256(stored.blob)
          : stored.sha256;

      if (!expectedSha || cachedHash === null || cachedHash === expectedSha) {
        options.onProgress?.(1);
        await store.pruneCountry(config.country, key);
        return buildLoadedModel(
          config,
          entry,
          stored.blob,
          "disk",
          true,
          cachedHash,
          store.backend
        );
      }
    }

    // Registro corrupto o de otra versión: se descarta y se vuelve a descargar.
    await store.remove(key);
  }

  const legacyBlob = await readLegacyBlobOnce(modelUrl);
  if (legacyBlob) {
    const legacyHash =
      verifyNetwork && expectedSha ? await sha256(legacyBlob) : null;
    const sizeMatches =
      expectedBytes === null || legacyBlob.size === expectedBytes;
    const hashMatches =
      !verifyNetwork ||
      !expectedSha ||
      legacyHash === null ||
      legacyHash === expectedSha;

    if (sizeMatches && hashMatches) {
      const record = buildRecord(
        config,
        key,
        legacyBlob,
        legacyHash ?? expectedSha,
        modelUrl
      );
      const persisted = await store.write(record);
      options.onProgress?.(1);
      await store.pruneCountry(config.country, key);
      return buildLoadedModel(
        config,
        entry,
        legacyBlob,
        "disk",
        persisted,
        record.sha256,
        store.backend
      );
    }
  }

  // El pedido de persistencia es opcional y no debe bloquear la descarga.
  void requestPersistentStorage();

  const blob = await fetchModelBlob(modelUrl, options);

  if (expectedBytes !== null && blob.size !== expectedBytes) {
    throw new Error(
      `El modelo descargado tiene un tamaño inesperado (${blob.size} bytes; se esperaban ${expectedBytes}). Revisa que los metadatos del modelo coincidan con el archivo publicado.`
    );
  }

  if (options.signal?.aborted) {
    throw new DOMException("La carga del modelo fue cancelada.", "AbortError");
  }

  let hashCode: string | null = null;
  if (verifyNetwork && expectedSha) {
    hashCode = await sha256(blob);
    if (hashCode && hashCode !== expectedSha) {
      throw new Error(
        "El hash del modelo no coincide con el manifiesto. Se canceló la carga."
      );
    }
  }

  const record = buildRecord(
    config,
    key,
    blob,
    hashCode ?? expectedSha,
    modelUrl
  );
  const persisted = await store.write(record);
  await store.pruneCountry(config.country, key);

  return buildLoadedModel(
    config,
    entry,
    blob,
    "network",
    persisted,
    record.sha256,
    store.backend
  );
};

/** Solo para pruebas: limpia el manifiesto y la migración ya intentada. */
export const __resetDocumentModelLoaderForTests = (): void => {
  manifestPromise = null;
  legacyAttemptedUrls.clear();
};
