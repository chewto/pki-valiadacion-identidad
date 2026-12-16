import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapturaDocumentoGuiada } from "./captura-documento-guiada.local";

const mocks = vi.hoisted(() => ({
  vision: {
    country: "COL" as string | null,
    phase: "downloading" as string,
    progress: 0.42,
    error: null as string | null,
    provider: null as string | null,
  },
  guide: {
    phase: "loading" as string,
    guide: null as unknown,
    checklist: [] as unknown[],
    provider: null as string | null,
    error: null as string | null,
    inferenceMs: null as number | null,
    videoRef: { current: null as HTMLVideoElement | null },
    orientationBlocked: false as boolean,
    captureNow: vi.fn(),
    retry: vi.fn(),
  },
}));

vi.mock("@nucleo/hooks/use-document-vision", () => ({
  useDocumentVision: () => mocks.vision,
}));

vi.mock("@nucleo/hooks/use-document-guide", () => ({
  useDocumentGuide: () => mocks.guide,
}));

const renderGuide = (options: { detectionOnly?: boolean } = {}) =>
  render(
    <CapturaDocumentoGuiada
      country="COL"
      tipoDocumento="CEDULA DE CIUDADANIA"
      lado="anverso"
      onCapture={vi.fn()}
      detectionOnly={options.detectionOnly}
    />
  );

const alignedFit = () => ({
  state: "aligned" as const,
  scaleRatio: 0.91,
  scalePercent: 91,
  closeness: 0.93,
  tolerance: 0.12,
  overflow: { left: 0, right: 0, top: 0, bottom: 0 },
});

const runGuideMocks = () => {
  mocks.vision.phase = "ready";
  mocks.vision.progress = 1;
  mocks.guide.phase = "running";
  mocks.guide.guide = {
    code: "ready",
    message: "Documento listo",
    hint: "Mantén el documento quieto",
    canCapture: true,
    missing: [],
    detectedLabels: ["NOMBRES"],
    fit: alignedFit(),
    containerBoxes: [],
  };
  mocks.guide.checklist = [
    {
      label: "NOMBRES",
      displayName: "Nombres",
      detected: true,
      required: true,
    },
  ];
  mocks.guide.provider = "wasm";
  mocks.guide.inferenceMs = 42;
};

const modelProgressBar = () =>
  screen.queryByRole("progressbar", {
    name: "Carga del modelo de documentos",
  });

describe("CapturaDocumentoGuiada", () => {
  beforeEach(() => {
    window.history.pushState({}, "", "/?guia=1");
    mocks.vision.phase = "downloading";
    mocks.vision.progress = 0.42;
    mocks.vision.error = null;
    mocks.guide.phase = "loading";
    mocks.guide.error = null;
    mocks.guide.guide = null;
    mocks.guide.checklist = [];
    mocks.guide.provider = null;
    mocks.guide.inferenceMs = null;
    mocks.guide.orientationBlocked = false;
    mocks.guide.retry.mockReset();
  });

  afterEach(() => {
    window.history.pushState({}, "", "/");
  });

  it("muestra la barra de descarga sin pantalla de consentimiento", () => {
    renderGuide();

    expect(screen.getByText("Descargando el modelo...")).toBeTruthy();
    expect(screen.getByText(/~21 MB/)).toBeTruthy();

    const progressBar = modelProgressBar();
    expect(progressBar).toBeTruthy();
    expect(progressBar?.getAttribute("aria-valuenow")).toBe("42");

    expect(screen.queryByText(/Guía con IA para colocar el documento/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Activar guía" })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Usar cámara normal" })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Prefiero la cámara normal" })
    ).toBeNull();
  });

  it("informa cuando el modelo ya se descargó y se está inicializando", () => {
    mocks.vision.phase = "initializing";
    renderGuide();

    expect(screen.getByText("Preparando el motor de visión...")).toBeTruthy();
    expect(
      screen.getByText(/El modelo ya está descargado/)
    ).toBeTruthy();
    expect(modelProgressBar()?.getAttribute("aria-valuenow")).toBeNull();
  });

  it("bloquea el paso ante un error y solo ofrece reintentar", () => {
    mocks.vision.phase = "error";
    mocks.vision.error = "No pudimos abrir la cámara.";
    mocks.guide.phase = "error";
    mocks.guide.error = "No pudimos abrir la cámara.";

    renderGuide();

    expect(screen.getByText("No pudimos iniciar la guía")).toBeTruthy();
    expect(screen.getByText("No pudimos abrir la cámara.")).toBeTruthy();

    const retryButton = screen.getByRole("button", { name: "Reintentar" });
    fireEvent.click(retryButton);
    expect(mocks.guide.retry).toHaveBeenCalledTimes(1);

    expect(
      screen.queryByRole("button", { name: "Usar captura normal" })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Prefiero la cámara normal" })
    ).toBeNull();
  });

  it("muestra checklist, captura manual y datos del motor en el modo completo", () => {
    runGuideMocks();
    renderGuide();

    expect(screen.getByLabelText("Campos detectados")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Capturar ahora" })
    ).toBeTruthy();
    expect(screen.getByText("Motor: wasm · 42 ms/frame")).toBeTruthy();
  });

  it("mantiene la guía lista aunque falten campos por detectar", () => {
    runGuideMocks();
    mocks.guide.checklist = [
      {
        label: "APELLIDOS",
        displayName: "Apellidos",
        detected: false,
        required: true,
      },
    ];
    renderGuide();

    expect(screen.getByText("Documento listo")).toBeTruthy();
    expect(screen.getByText("Mantén el documento quieto")).toBeTruthy();
    expect(screen.getByLabelText("Campos detectados")).toBeTruthy();
    expect(screen.queryByText(/Aún no se ven/)).toBeNull();
  });

  it("con detectionOnly deja solo la cámara, la guía y los estados", () => {
    runGuideMocks();
    renderGuide({ detectionOnly: true });

    expect(document.querySelector(".document-guide-shell video")).toBeTruthy();
    expect(screen.getByText("Documento listo")).toBeTruthy();
    expect(screen.getByText("Mantén el documento quieto")).toBeTruthy();

    expect(screen.queryByLabelText("Campos detectados")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Capturar ahora" })
    ).toBeNull();
    expect(screen.queryByText(/Motor:/)).toBeNull();
  });

  it("mantiene el error y el reintento con detectionOnly", () => {
    mocks.vision.phase = "error";
    mocks.guide.phase = "error";
    mocks.guide.error = "No pudimos abrir la cámara.";

    renderGuide({ detectionOnly: true });

    expect(screen.getByText("No pudimos iniciar la guía")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Reintentar" })
    ).toBeTruthy();
  });

  it("muestra solo el marco principal, sin recuadros de detección ni indicador de tamaño", () => {
    runGuideMocks();
    renderGuide({ detectionOnly: true });

    const target = document.querySelector(".document-guide-target");
    expect(target).toBeTruthy();
    expect(target?.classList.contains("is-valid")).toBe(true);
    expect(document.querySelector(".document-guide-box")).toBeNull();
    expect(document.querySelector(".document-guide-fit")).toBeNull();
    expect(screen.queryByText("Tamaño ideal")).toBeNull();
  });

  it("mantiene la instrucción arriba aunque el documento esté lejos y no muestra porcentajes", () => {
    runGuideMocks();
    mocks.guide.guide = {
      ...(mocks.guide.guide as Record<string, unknown>),
      code: "too_far",
      message: "Acerca el documento.",
      hint: "Acércalo hasta que ocupe el recuadro.",
      canCapture: false,
      fit: {
        ...alignedFit(),
        state: "too_far",
        scaleRatio: 0.45,
        scalePercent: 45,
        closeness: 0.38,
      },
    };
    renderGuide({ detectionOnly: true });

    const top = document.querySelector(".document-guide-top");
    expect(top?.textContent).toContain("Acerca el documento.");
    expect(screen.queryByText(/Acerca ·/)).toBeNull();
    expect(
      document
        .querySelector(".document-guide-target")
        ?.classList.contains("is-valid")
    ).toBe(false);
  });

  it("avisa cuando el teléfono está en horizontal y retira el marco", () => {
    runGuideMocks();
    mocks.guide.orientationBlocked = true;
    renderGuide({ detectionOnly: true });

    const top = document.querySelector(".document-guide-top");
    expect(top?.textContent).toContain("Coloca el teléfono en vertical.");
    expect(document.querySelector(".document-guide-target")).toBeNull();
  });
});
