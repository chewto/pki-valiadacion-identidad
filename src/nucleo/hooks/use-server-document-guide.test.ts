import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocumentCamera } from "./use-document-camera";
import { useServerDocumentGuide } from "./use-server-document-guide";
import {
  createDocumentGuideSession,
  requestDocumentGuideFrame,
  submitDocumentGuideCapture,
} from "../vision/document-guide.server";
import type {
  GuideDetectionResult,
  ServerGuideFrame,
  ServerGuideSession,
} from "../vision/document-guide.types";

vi.mock("./use-document-camera", () => ({
  useDocumentCamera: vi.fn(),
}));

vi.mock("../vision/document-guide.server", () => ({
  DocumentGuideError: class extends Error {},
  createDocumentGuideSession: vi.fn(),
  requestDocumentGuideFrame: vi.fn(),
  submitDocumentGuideCapture: vi.fn(),
}));

const orientation = vi.hoisted(() => ({ blocked: false }));

vi.mock("./use-guia-orientacion", async () => {
  const actual = await vi.importActual<
    typeof import("./use-guia-orientacion")
  >("./use-guia-orientacion");
  return {
    ...actual,
    useGuiaOrientacion: () => orientation.blocked,
  };
});

const video = { videoWidth: 1280, videoHeight: 720 };
const camera = {
  videoRef: { current: video },
  status: "ready",
  error: null,
  start: vi.fn(),
  stop: vi.fn(),
  capturePreview: vi.fn(),
  capturePayload: vi.fn(),
  capture: vi.fn(),
};

const session: ServerGuideSession = {
  protocolVersion: 1,
  sessionId: "sesion-1",
  guideToken: "token-1",
  expiresAt: 1_900_000_000,
  target: { x1: 0.06, y1: 0.08, x2: 0.94, y2: 0.92 },
  stableMs: 1200,
  frame: { maxLongEdge: 1280, minLongEdge: 320, maxBytes: 1_500_000, quality: 0.65 },
  capture: { maxConsecutiveRejections: 3, cooldownMs: 0 },
  modelVersion: "colombia-v0.1.pt",
};

const fit = {
  state: "aligned" as const,
  scaleRatio: 1,
  scalePercent: 100,
  closeness: 1,
  tolerance: 0.12,
  overflow: { left: 0, right: 0, top: 0, bottom: 0 },
};

const readyFrame: ServerGuideFrame = {
  sessionId: "sesion-1",
  frameId: 1,
  code: "ready",
  canCapture: true,
  documentBox: { x1: 0.08, y1: 0.1, x2: 0.92, y2: 0.9 },
  containerBoxes: [],
  fit,
  guideToken: "token-2",
  stableMs: 1200,
};

const detection: GuideDetectionResult = { documentoValido: true, etiquetas: ["CEDULA_CIUDADANIA_FRONTAL"] };
const captureBlob = new Blob(["capture"], { type: "image/jpeg" });

const renderGuide = (onCapture = vi.fn()) =>
  renderHook(() =>
    useServerDocumentGuide({
      country: "COL",
      tipoDocumento: "CEDULA DE CIUDADANIA",
      lado: "anverso",
      onCapture,
    })
  );

describe("useServerDocumentGuide", () => {
  beforeEach(() => {
    window.history.pushState({}, "", "/?guia=1");
    vi.clearAllMocks();
    orientation.blocked = false;
    vi.mocked(useDocumentCamera).mockReturnValue(camera as never);
    camera.start.mockResolvedValue(true);
    camera.capturePreview.mockResolvedValue(new Blob(["frame"], { type: "image/jpeg" }));
    camera.capturePayload.mockResolvedValue({
      blob: captureBlob,
      dataUrl: "data:image/jpeg;base64,AAAA",
      width: 1280,
      height: 720,
    });
    vi.mocked(createDocumentGuideSession).mockResolvedValue(session);
    vi.mocked(requestDocumentGuideFrame).mockResolvedValue(readyFrame);
    vi.mocked(submitDocumentGuideCapture).mockResolvedValue({
      accepted: true,
      detection,
    });
  });

  afterEach(() => {
    window.history.pushState({}, "", "/");
  });

  it("captura automáticamente cuando el servidor confirma y entrega una sola imagen", async () => {
    const onCapture = vi.fn();

    const { result } = renderGuide(onCapture);

    await waitFor(() => expect(onCapture).toHaveBeenCalledTimes(1));

    expect(onCapture).toHaveBeenCalledWith(
      "data:image/jpeg;base64,AAAA",
      detection
    );
    expect(createDocumentGuideSession).toHaveBeenCalledWith(
      expect.objectContaining({ width: 1280, height: 720 }),
      expect.any(AbortSignal)
    );
    expect(camera.capturePayload).toHaveBeenCalledWith(1600, 0.85);
    expect(submitDocumentGuideCapture).toHaveBeenCalledTimes(1);
    expect(camera.stop).toHaveBeenCalled();

    // La única foto capturada es también la que recibe el filtro del servidor.
    const uploaded = vi.mocked(submitDocumentGuideCapture).mock.calls[0][2];
    expect(uploaded).toBe(captureBlob);
    expect(result.current.phase).toBe("capturing");
  });

  it("un rechazo reanuda la guía sin invocar el OCR ni detener permanentemente la cámara", async () => {
    const onCapture = vi.fn();
    vi.mocked(requestDocumentGuideFrame)
      .mockResolvedValueOnce(readyFrame)
      .mockResolvedValue({
        ...readyFrame,
        frameId: 2,
        code: "too_far",
        canCapture: false,
        guideToken: "token-3",
      });
    vi.mocked(submitDocumentGuideCapture).mockResolvedValue({
      accepted: false,
      reason: "too_far",
      code: "too_far",
      fit: { ...fit, state: "too_far", scalePercent: 60 },
      documentBox: { x1: 0.2, y1: 0.2, x2: 0.8, y2: 0.8 },
      guideToken: "token-rechazo",
    });

    const { result } = renderGuide(onCapture);

    // El rechazo respeta el mínimo de 1,5 s antes de pedir otro frame.
    await waitFor(
      () =>
        expect(vi.mocked(requestDocumentGuideFrame)).toHaveBeenCalledTimes(2),
      { timeout: 2500 }
    );

    expect(onCapture).not.toHaveBeenCalled();
    expect(camera.stop).not.toHaveBeenCalled();
    expect(result.current.phase).toBe("running");
    expect(result.current.guide?.code).toBe("too_far");
  });

  it("en horizontal no abre cámara ni consulta el servidor y reinicia al volver a vertical", async () => {
    orientation.blocked = true;
    vi.mocked(requestDocumentGuideFrame).mockResolvedValue({
      ...readyFrame,
      code: "no_document",
      canCapture: false,
      guideToken: "token-sin-documento",
    });

    const { rerender } = renderGuide();
    await act(async () => {});

    expect(camera.start).not.toHaveBeenCalled();
    expect(createDocumentGuideSession).not.toHaveBeenCalled();
    expect(requestDocumentGuideFrame).not.toHaveBeenCalled();

    orientation.blocked = false;
    rerender();

    await waitFor(() =>
      expect(createDocumentGuideSession).toHaveBeenCalledTimes(1)
    );
    await waitFor(() =>
      expect(requestDocumentGuideFrame).toHaveBeenCalledTimes(1)
    );
    expect(camera.start).toHaveBeenCalledTimes(1);
  });

  it("una rotación mientras se prepara la foto evita enviar la captura", async () => {
    let resolveCapture!: (value: {
      blob: Blob;
      dataUrl: string;
      width: number;
      height: number;
    }) => void;
    camera.capturePayload.mockReturnValue(
      new Promise((resolve) => {
        resolveCapture = resolve;
      })
    );

    const { rerender } = renderGuide();
    await waitFor(() => expect(camera.capturePayload).toHaveBeenCalled());

    orientation.blocked = true;
    rerender();

    await act(async () => {
      resolveCapture({
        blob: captureBlob,
        dataUrl: "data:image/jpeg;base64,AAAA",
        width: 1280,
        height: 720,
      });
    });

    expect(submitDocumentGuideCapture).not.toHaveBeenCalled();
    expect(camera.stop).toHaveBeenCalled();
  });

  it("cancelar/desmontar no permite que una respuesta tardía continúe la captura", async () => {
    const onCapture = vi.fn();
    let resolveSession!: (value: ServerGuideSession) => void;
    vi.mocked(createDocumentGuideSession).mockReturnValue(
      new Promise((resolve) => {
        resolveSession = resolve;
      })
    );

    const { unmount } = renderGuide(onCapture);
    await waitFor(() => expect(createDocumentGuideSession).toHaveBeenCalled());

    unmount();
    await act(async () => {
      resolveSession(session);
    });

    expect(camera.stop).toHaveBeenCalled();
    expect(onCapture).not.toHaveBeenCalled();
    expect(requestDocumentGuideFrame).not.toHaveBeenCalled();
  });
});
