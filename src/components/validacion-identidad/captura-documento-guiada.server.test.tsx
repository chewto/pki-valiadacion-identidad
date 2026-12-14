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

  it("dibuja el objetivo del servidor y muestra la instrucción sin UI de descarga", () => {
    const { container } = renderServerGuide();

    expect(screen.getByText("Perfecto, no muevas.")).toBeTruthy();
    expect(screen.getByText("Tamaño ideal")).toBeTruthy();
    expect(container.querySelector(".document-guide-target")).toBeTruthy();
    expect(container.querySelector(".document-guide-box")).toBeTruthy();
    expect(screen.queryByText(/Descargando el modelo/i)).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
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
    expect(screen.getByText("Conexión lenta")).toBeTruthy();
    expect(screen.getByText("Acerca · 50%")).toBeTruthy();
  });
});
