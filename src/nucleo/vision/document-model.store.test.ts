// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  buildModelKey,
  createIndexedDbStore,
  type DocumentModelStore,
  type StoredModelRecord,
} from "./document-model.store";

const MODEL_KEY = buildModelKey("COL", "colombia.onnx", "aa".repeat(32), 8);
const STALE_KEY = buildModelKey("COL", "colombia.onnx", "bb".repeat(32), 8);
const OTHER_COUNTRY_KEY = buildModelKey(
  "HND",
  "honduras.onnx",
  "cc".repeat(32),
  8
);

const createRecord = (
  key: string,
  country: StoredModelRecord["country"]
): StoredModelRecord => {
  const parts = key.split(":");
  return {
    key,
    country,
    fileName: `${country.toLowerCase()}.onnx`,
    sha256: parts[parts.length - 1] ?? null,
    size: 5,
    blob: new Blob(["model"]),
    url: "https://cdn.test/model.onnx",
    savedAt: Date.now(),
  };
};

describe("createIndexedDbStore", () => {
  let store: DocumentModelStore;

  beforeEach(async () => {
    store = createIndexedDbStore();
    await store.clear();
  });

  it("guarda y lee el modelo como Blob", async () => {
    const record = createRecord(MODEL_KEY, "COL");

    await expect(store.write(record)).resolves.toBe(true);

    const loaded = await store.read(MODEL_KEY);
    if (!loaded) throw new Error("Se esperaba el modelo guardado.");
    expect(loaded.size).toBe(5);
    expect(loaded.sha256).toBe("aa".repeat(32));
    expect(await loaded.blob.text()).toBe("model");
  });

  it("poda únicamente los modelos anteriores del mismo país", async () => {
    await store.write(createRecord(STALE_KEY, "COL"));
    await store.write(createRecord(MODEL_KEY, "COL"));
    await store.write(createRecord(OTHER_COUNTRY_KEY, "HND"));

    await store.pruneCountry("COL", MODEL_KEY);

    expect(await store.read(STALE_KEY)).toBeNull();
    expect(await store.read(MODEL_KEY)).not.toBeNull();
    expect(await store.read(OTHER_COUNTRY_KEY)).not.toBeNull();
  });

  it("devuelve null para claves que no existen y limpia todo", async () => {
    expect(await store.read("model:COL:no-existe")).toBeNull();

    await store.write(createRecord(MODEL_KEY, "COL"));
    await store.clear();

    expect(await store.read(MODEL_KEY)).toBeNull();
  });

  it("vuelve a abrir la base si el navegador la borra con la página abierta", async () => {
    const record = createRecord(MODEL_KEY, "COL");
    await expect(store.write(record)).resolves.toBe(true);

    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("noa-document-models");
      request.onsuccess = () => resolve();
      request.onerror = () =>
        reject(request.error ?? new Error("No se pudo borrar la base."));
      request.onblocked = () => reject(new Error("La base quedó bloqueada."));
    });

    // La conexión anterior queda cerrada por el borrado; el store debe
    // reconectar en la misma página en lugar de fallar para siempre.
    await expect(store.write(record)).resolves.toBe(true);
    expect(await store.read(MODEL_KEY)).not.toBeNull();
  });
});
