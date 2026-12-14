import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  COL_SHA: "a1".repeat(32),
  HND_SHA: "b2".repeat(32),
}));

vi.mock("./document-model.config", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./document-model.config")>();
  return {
    ...actual,
    DOCUMENT_MODEL_MANIFEST_URL: null,
    FALLBACK_MODEL_BYTES: { "colombia-vtest.onnx": 8, "honduras-vtest.onnx": 8 },
    FALLBACK_MODEL_SHA256: {
      "colombia-vtest.onnx": mocks.COL_SHA,
      "honduras-vtest.onnx": mocks.HND_SHA,
    },
    getCountryModelFile: (country: string) =>
      country === "COL"
        ? { country: "COL" as const, fileName: "colombia-vtest.onnx" }
        : country === "HND"
          ? { country: "HND" as const, fileName: "honduras-vtest.onnx" }
          : null,
    getModelUrl: (country: string) =>
      country === "COL"
        ? "https://cdn.test/colombia-vtest.onnx"
        : country === "HND"
          ? "https://cdn.test/honduras-vtest.onnx"
          : null,
  };
});

import {
  __resetDocumentModelLoaderForTests,
  loadDocumentModel,
} from "./document-model.loader";
import {
  buildModelKey,
  createMemoryStore,
  type DocumentModelStore,
} from "./document-model.store";

const PAYLOAD = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

const hexToBuffer = (hex: string): ArrayBuffer => {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes.buffer;
};

const fakeResponse = (bytes: Uint8Array): Response =>
  ({
    ok: true,
    status: 200,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "content-length"
          ? String(bytes.byteLength)
          : null,
    },
    body: null,
    blob: async () => new Blob([bytes]),
  }) as unknown as Response;

const expectedKey = () =>
  buildModelKey(
    "COL",
    "colombia-vtest.onnx",
    mocks.COL_SHA,
    PAYLOAD.byteLength
  );

describe("document-model.loader", () => {
  let store: DocumentModelStore;
  let fetchMock: ReturnType<typeof vi.fn>;
  let digest: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    __resetDocumentModelLoaderForTests();
    vi.stubEnv("VITE_DOCUMENT_MODEL_VERIFY_HASH", "true");
    vi.stubEnv("VITE_DOCUMENT_MODEL_VERIFY_CACHED_HASH", "false");
    store = createMemoryStore();
    fetchMock = vi.fn(async () => fakeResponse(PAYLOAD));
    digest = vi.fn(async () => hexToBuffer(mocks.COL_SHA));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("crypto", { subtle: { digest } });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("descarga una sola vez y reutiliza el store en la siguiente carga", async () => {
    const onProgress = vi.fn();
    const first = await loadDocumentModel("COL", { store, onProgress });

    expect(first.source).toBe("network");
    expect(first.persisted).toBe(true);
    expect(first.backend).toBe("memory");
    expect(first.modelBlob.size).toBe(PAYLOAD.byteLength);
    expect(onProgress).toHaveBeenLastCalledWith(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const second = await loadDocumentModel("COL", { store });

    expect(second.source).toBe("disk");
    expect(second.persisted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("no vuelve a calcular el hash cuando el modelo sale de la caché", async () => {
    await loadDocumentModel("COL", { store });
    expect(digest).toHaveBeenCalledTimes(1);

    await loadDocumentModel("COL", { store });
    expect(digest).toHaveBeenCalledTimes(1);
  });

  it("descarta un registro con tamaño incorrecto y vuelve a descargar", async () => {
    await store.write({
      key: expectedKey(),
      country: "COL",
      fileName: "colombia-vtest.onnx",
      sha256: mocks.COL_SHA,
      size: 4,
      blob: new Blob([new Uint8Array(4)]),
      url: "https://cdn.test/colombia-vtest.onnx",
      savedAt: 0,
    });

    const model = await loadDocumentModel("COL", { store });

    expect(model.source).toBe("network");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rechaza la descarga si el tamaño no coincide y no la guarda", async () => {
    fetchMock.mockResolvedValue(
      fakeResponse(new Uint8Array([1, 2, 3, 4, 5, 6, 7]))
    );

    await expect(loadDocumentModel("COL", { store })).rejects.toThrow(
      /tamaño inesperado/
    );
    expect(await store.read(expectedKey())).toBeNull();
  });

  it("rechaza la descarga si el hash no coincide y no la guarda", async () => {
    digest.mockResolvedValue(hexToBuffer("ff".repeat(32)));

    await expect(loadDocumentModel("COL", { store })).rejects.toThrow(/hash/);
    expect(await store.read(expectedKey())).toBeNull();
  });

  it("sigue funcionando si el navegador no puede guardar el modelo", async () => {
    const failingStore: DocumentModelStore = {
      ...createMemoryStore(),
      write: async () => false,
    };

    const model = await loadDocumentModel("COL", { store: failingStore });

    expect(model.source).toBe("network");
    expect(model.persisted).toBe(false);
    expect(model.modelBlob.size).toBe(PAYLOAD.byteLength);
  });

  it("propaga la cancelación de la descarga sin guardar", async () => {
    const controller = new AbortController();
    controller.abort();
    fetchMock.mockRejectedValue(
      new DOMException("La carga fue cancelada.", "AbortError")
    );

    await expect(
      loadDocumentModel("COL", { store, signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(await store.read(expectedKey())).toBeNull();
  });

  it("rechaza países sin modelo sin tocar la red", async () => {
    await expect(loadDocumentModel("PER", { store })).rejects.toThrow(
      /No hay modelo configurado/
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
