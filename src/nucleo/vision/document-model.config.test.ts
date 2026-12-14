import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COLOMBIA_LABELS,
  FALLBACK_MODEL_BYTES,
  FALLBACK_MODEL_SHA256,
  HONDURAS_LABELS,
  getCountryModelFile,
  getDocumentGuideEngine,
  getGuideProfile,
  getModelUrl,
  toModelResolveUrl,
} from "./document-model.config";

describe("document-model.config", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("usa el servidor por defecto y solo activa el motor local de forma explícita", () => {
    vi.stubEnv("VITE_DOCUMENT_GUIDE_ENGINE", "");
    expect(getDocumentGuideEngine()).toBe("server");

    vi.stubEnv("VITE_DOCUMENT_GUIDE_ENGINE", "local");
    vi.stubEnv("VITE_DOCUMENT_LOCAL_MODEL_ENABLED", "false");
    expect(getDocumentGuideEngine()).toBe("server");

    vi.stubEnv("VITE_DOCUMENT_LOCAL_MODEL_ENABLED", "true");
    expect(getDocumentGuideEngine()).toBe("local");
  });

  it("convierte enlaces blob de Hugging Face a resolve", () => {
    expect(
      toModelResolveUrl(
        "https://huggingface.co/chuito1503/noaexport-modelos/blob/main/colombia-v0.1.onnx"
      )
    ).toBe(
      "https://huggingface.co/chuito1503/noaexport-modelos/resolve/main/colombia-v0.1.onnx"
    );
  });

  it("expone los modelos por país", () => {
    expect(getCountryModelFile("COL")?.fileName).toBe("colombia-v0.1.onnx");
    expect(getCountryModelFile("HND")?.fileName).toBe("honduras-v0.1.onnx");
    expect(getCountryModelFile("PER")).toBeNull();
    expect(getModelUrl("COL")).toContain("colombia-v0.1.onnx");
  });

  it("resuelve la precisión configurada con los archivos publicados", () => {
    expect(getCountryModelFile("COL", "int8")?.fileName).toBe(
      "colombia-v0.1.onnx"
    );
    expect(getCountryModelFile("HND", "int8")?.fileName).toBe(
      "honduras-v0.1.onnx"
    );
    expect(FALLBACK_MODEL_SHA256["colombia-v0.1.onnx"]).toMatch(
      /^[a-f0-9]{64}$/
    );
    expect(FALLBACK_MODEL_BYTES["colombia-v0.1.onnx"]).toBeGreaterThan(0);
    expect(FALLBACK_MODEL_SHA256["honduras-v0.1.onnx"]).toMatch(
      /^[a-f0-9]{64}$/
    );
    expect(FALLBACK_MODEL_BYTES["honduras-v0.1.onnx"]).toBeGreaterThan(0);
  });

  it("mantiene los labels alineados con los ONNX", () => {
    expect(COLOMBIA_LABELS).toHaveLength(33);
    expect(HONDURAS_LABELS).toHaveLength(18);
    expect(COLOMBIA_LABELS).toContain("CEDULA_DIGITAL_FRONTAL");
    expect(HONDURAS_LABELS).toContain("dni_reverso");
  });

  it("resuelve perfiles de guía por país, tipo y lado", () => {
    const colombia = getGuideProfile(
      "COL",
      "CEDULA DE CIUDADANIA",
      "anverso"
    );
    expect(colombia?.containers).toContain("CEDULA_DIGITAL_FRONTAL");
    expect(colombia?.required).toContain("NUMERO_DOCUMENTO");

    const honduras = getGuideProfile("HND", "DNI", "reverso");
    expect(honduras?.containers).toEqual(["dni_reverso"]);

    expect(getGuideProfile("HND", "PASAPORTE", "anverso")).toBeNull();
  });
});
