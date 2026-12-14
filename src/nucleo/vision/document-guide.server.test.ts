import { beforeEach, describe, expect, it, vi } from "vitest";
import api from "../api-urls/api";
import {
  DocumentGuideError,
  createDocumentGuideSession,
  requestDocumentGuideFrame,
  submitDocumentGuideCapture,
} from "./document-guide.server";

vi.mock("../api-urls/api", () => ({
  default: { post: vi.fn() },
}));

const post = vi.mocked(api.post);
const signal = new AbortController().signal;

const sessionPayload = {
  protocolVersion: 1,
  sessionId: "sesion-1",
  guideToken: "token-1",
  expiresAt: 1_900_000_000,
  target: { x1: 0.06, y1: 0.08, x2: 0.94, y2: 0.92 },
  stableMs: 1200,
  frame: { maxLongEdge: 1280, minLongEdge: 320, maxBytes: 1_500_000, quality: 0.65 },
  capture: { maxConsecutiveRejections: 3, cooldownMs: 400 },
  modelVersion: "colombia-v0.1.pt",
};

const validFit = {
  state: "aligned",
  scaleRatio: 1,
  scalePercent: 100,
  closeness: 1,
  tolerance: 0.12,
  overflow: { left: 0, right: 0, top: 0, bottom: 0 },
};

const framePayload = {
  sessionId: "sesion-1",
  frameId: 2,
  code: "ready",
  canCapture: true,
  documentBox: { x1: 0.08, y1: 0.1, x2: 0.92, y2: 0.9 },
  containerBoxes: [
    { label: "CEDULA_CIUDADANIA_FRONTAL", box: { x1: 0.08, y1: 0.1, x2: 0.92, y2: 0.9 } },
  ],
  fit: validFit,
  guideToken: "token-2",
  stableMs: 1200,
};

describe("document-guide.server", () => {
  beforeEach(() => {
    post.mockReset();
  });

  it("crea la sesión y envía las dimensiones de la cámara", async () => {
    post.mockResolvedValue({ data: sessionPayload });

    const session = await createDocumentGuideSession(
      {
        country: "COL",
        documentType: "CEDULA DE CIUDADANIA",
        side: "anverso",
        width: 1280,
        height: 720,
      },
      signal
    );

    expect(session.sessionId).toBe("sesion-1");
    expect(session.target.x1).toBe(0.06);
    expect(post.mock.calls[0][0]).toContain("/document/guide/sessions");
    expect(post.mock.calls[0][1]).toMatchObject({ country: "COL", width: 1280 });
  });

  it("envía el frame como FormData con token y archivo", async () => {
    post.mockResolvedValue({ data: framePayload });
    const image = new Blob(["frame"], { type: "image/jpeg" });

    const frame = await requestDocumentGuideFrame("sesion-1", "token-1", 2, image, signal);

    expect(frame.code).toBe("ready");
    expect(frame.canCapture).toBe(true);
    const form = post.mock.calls[0][1] as FormData;
    expect(form.get("guideToken")).toBe("token-1");
    expect(form.get("frameId")).toBe("2");
    expect(post.mock.calls[0][0]).toContain("/document/guide/sessions/sesion-1/frames");
  });

  it("interpreta una captura aceptada con su detección", async () => {
    post.mockResolvedValue({
      data: {
        accepted: true,
        detection: { documentoValido: true, etiquetas: ["CEDULA_CIUDADANIA_FRONTAL"] },
      },
    });

    const result = await submitDocumentGuideCapture(
      "sesion-1",
      "token-2",
      new Blob(["capture"], { type: "image/jpeg" }),
      signal
    );

    expect(result.accepted).toBe(true);
    if (result.accepted) {
      expect(result.detection.documentoValido).toBe(true);
      expect(result.detection.etiquetas).toEqual(["CEDULA_CIUDADANIA_FRONTAL"]);
    }
  });

  it("interpreta un rechazo sin convertirlo en error de red", async () => {
    post.mockResolvedValue({
      data: {
        accepted: false,
        reason: "too_far",
        code: "too_far",
        fit: validFit,
        documentBox: { x1: 0.3, y1: 0.3, x2: 0.5, y2: 0.5 },
        guideToken: "token-3",
      },
    });

    const result = await submitDocumentGuideCapture(
      "sesion-1",
      "token-2",
      new Blob(["capture"], { type: "image/jpeg" }),
      signal
    );

    expect(result.accepted).toBe(false);
    if (!result.accepted) {
      expect(result.reason).toBe("too_far");
      expect(result.guideToken).toBe("token-3");
    }
  });

  it("distingue sesión expirada, saturación y respuesta incompleta", async () => {
    post.mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        status: 410,
        data: { code: "guide_session_expired", message: "expiró" },
        headers: {},
      },
    });
    await expect(
      requestDocumentGuideFrame("sesion-1", "token-1", 1, new Blob(["x"]), signal)
    ).rejects.toMatchObject({ code: "guide_session_expired" });

    post.mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        status: 503,
        data: { code: "guide_model_busy", message: "ocupado" },
        headers: { "retry-after": "2" },
      },
    });
    await expect(
      requestDocumentGuideFrame("sesion-1", "token-1", 1, new Blob(["x"]), signal)
    ).rejects.toMatchObject({ code: "guide_model_busy", retryAfterMs: 2000 });

    post.mockResolvedValueOnce({ data: { sessionId: "sesion-1" } });
    await expect(
      createDocumentGuideSession(
        { country: "COL", documentType: "CEDULA DE CIUDADANIA", side: "anverso", width: 10, height: 10 },
        signal
      )
    ).rejects.toBeInstanceOf(DocumentGuideError);
  });
});
