import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useServerDocumentGuide } from "../../nucleo/hooks/use-server-document-guide";
import { CapturaDocumentoGuiadaServidor } from "./captura-documento-guiada.server";

vi.mock("../../nucleo/hooks/use-server-document-guide", async () => {
  const actual = await vi.importActual<
    typeof import("../../nucleo/hooks/use-server-document-guide")
  >("../../nucleo/hooks/use-server-document-guide");
  return {
    ...actual,
    useServerDocumentGuide: vi.fn(),
  };
});

const guide = {
  sessionId: "sesion-1",
  frameId: 1,
  code: "ready" as const,
  canCapture: true,
  documentBox: { x1: 0.08, y1: 0.1, x2: 0.92, y2: 0.9 },
  containerBoxes: [
    {
      label: "CEDULA_CIUDADANIA_FRONTAL",
      box: { x1: 0.08, y1: 0.1, x2: 0.92, y2: 0.9 },
    },
  ],
  fit: {
    state: "aligned" as const,
    scaleRatio: 1,
    scalePercent: 100,
    closeness: 1,
    tolerance: 0.12,
    overflow: { left: 0, right: 0, top: 0, bottom: 0 },
  },
  guideToken: "token-2",
  stableMs: 1200,
};

const hookState = (): ReturnType<typeof useServerDocumentGuide> => ({
  phase: "running" as const,
  guide: { ...guide },
  target: { x1: 0.06, y1: 0.08, x2: 0.94, y2: 0.92 },
  networkStatus: "online" as const,
  error: null,
  videoRef: { current: null },
  orientationBlocked: false,
  cameraStatus: "ready" as const,
  cameraError: null,
  retry: vi.fn(),
});

const renderServerGuide = () =>
  render(
    <CapturaDocumentoGuiadaServidor
      country="COL"
      tipoDocumento="CEDULA DE CIUDADANIA"
      lado="anverso"
      onCapture={vi.fn()}
      detectionOnly
    />
  );

describe("CapturaDocumentoGuiadaServidor", () => {
  beforeEach(() => {
    vi.mocked(useServerDocumentGuide).mockReturnValue(hookState());
  });

  it("muestra solo la guía principal y la instrucción arriba", () => {
    renderServerGuide();

    const top = document.querySelector(".document-guide-top");
    expect(top?.textContent).toContain("Perfecto, no muevas.");
    expect(
      document
        .querySelector(".document-guide-target")
        ?.classList.contains("is-valid")
    ).toBe(true);
    expect(document.querySelector(".document-guide-box")).toBeNull();
    expect(document.querySelector(".document-guide-fit")).toBeNull();
    expect(document.querySelector(".document-guide-badge")).toBeNull();
    expect(screen.queryByText("Tamaño ideal")).toBeNull();
    expect(screen.queryByText(/Descargando el modelo/i)).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("bloquea el desplazamiento mientras la guía está abierta y lo restaura al cerrarla", () => {
    const { unmount } = renderServerGuide();

    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(document.body.style.overflow).toBe("hidden");

    unmount();

    expect(document.documentElement.style.overflow).toBe("");
    expect(document.body.style.overflow).toBe("");
  });

  it("mantiene el marco verde mientras se valida la captura", () => {
    vi.mocked(useServerDocumentGuide).mockReturnValue({
      ...hookState(),
      phase: "capturing",
    });

    renderServerGuide();

    const target = document.querySelector(".document-guide-target");
    expect(target).toBeTruthy();
    expect(target?.classList.contains("is-valid")).toBe(true);
    expect(
      document.querySelector(".document-guide-top")?.textContent
    ).toContain("Validando la captura...");
  });

  it("avisa en la parte superior cuando la orientación pausa la guía", () => {
    vi.mocked(useServerDocumentGuide).mockReturnValue({
      ...hookState(),
      phase: "idle",
      orientationBlocked: true,
    });

    renderServerGuide();

    const top = document.querySelector(".document-guide-top");
    expect(top?.textContent).toContain("Coloca el teléfono en vertical.");
    expect(document.querySelector(".document-guide-target")).toBeNull();
  });

  it("muestra el estado de red sin reemplazar la instrucción del documento", () => {
    vi.mocked(useServerDocumentGuide).mockReturnValue({
      ...hookState(),
      networkStatus: "slow",
      guide: {
        ...guide,
        code: "too_far",
        canCapture: false,
        fit: {
          state: "too_far",
          scaleRatio: 0.5,
          scalePercent: 50,
          closeness: 0.4,
          tolerance: 0.12,
          overflow: { left: 0, right: 0, top: 0, bottom: 0 },
        },
      },
    });

    renderServerGuide();

    expect(screen.getByText("Acerca el documento.")).toBeTruthy();
    expect(screen.getByText(/Conexión lenta/)).toBeTruthy();
    expect(screen.queryByText("Acerca · 50%")).toBeNull();
    expect(
      document
        .querySelector(".document-guide-target")
        ?.classList.contains("is-valid")
    ).toBe(false);
  });
});
