import { useEffect, useState, type CSSProperties } from "react";
import { Spinner } from "reactstrap";
import {
  getCountryOrientationMode,
  isDocumentGuideSupported,
  type GuideSide,
} from "../../nucleo/vision/document-model.config";
import {
  GUIDE_TARGET_RECT,
  NO_FIT,
} from "../../nucleo/vision/document-fit";
import { useDocumentGuide } from "../../nucleo/hooks/use-document-guide";
import { useDocumentVision } from "../../nucleo/hooks/use-document-vision";
import { describeGuide } from "../../nucleo/vision/document-guide";
import "@styles/documento-guia.css";

interface Props {
  country: string;
  tipoDocumento: string;
  lado: GuideSide;
  onCapture: (dataUrl: string) => void;
  /**
   * Deja únicamente la cámara con las detecciones y los estados de carga/error.
   * Oculta el checklist de campos, el botón de captura manual y los datos del
   * motor. La captura automática sigue funcionando. La página de diagnóstico
   * usa el modo completo por defecto.
   */
  detectionOnly?: boolean;
  /**
   * Muestra el detector en un modal a pantalla completa (100dvh) sin scroll.
   */
  modal?: boolean;
  /**
   * Se invoca cuando el documento/país no está soportado por el modelo de guía.
   */
  onUnsupported?: () => void;
  /**
   * Contenido alternativo a mostrar cuando el documento no está soportado.
   */
  fallback?: React.ReactNode;
}

const modelSizeLabel = (country: string): string =>
  country === "HND" ? "~97 MB" : "~77 MB";

export const CapturaDocumentoGuiada: React.FC<Props> = ({
  country,
  tipoDocumento,
  lado,
  onCapture,
  detectionOnly = false,
  modal = false,
  onUnsupported,
  fallback = null,
}) => {
  const guideSupported = isDocumentGuideSupported(country, tipoDocumento, lado);
  const orientationMode = getCountryOrientationMode(country);

  useEffect(() => {
    if (!guideSupported) {
      onUnsupported?.();
    }
  }, [guideSupported, onUnsupported]);

  useEffect(() => {
    if (!modal || !guideSupported) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [modal]);
  // Estado de la precarga que arrancó al iniciar la validación.
  const vision = useDocumentVision();
  const {
    phase,
    guide,
    checklist,
    provider,
    error,
    inferenceMs,
    sampleIntervalMs,
    videoRef,
    captureNow,
    retry,
  } = useDocumentGuide({
    country,
    tipoDocumento,
    lado,
    onCapture,
    reportDetails: !detectionOnly,
  });

  const isRunning = phase === "running";
  const isCapturing = phase === "capturing";
  const isError = phase === "error" || phase === "unavailable";
  const isPreparing = !isRunning && !isCapturing && !isError;
  const isModelDownloading = vision.phase === "downloading";
  const isModelInitializing = vision.phase === "initializing";
  const progressPercent = Math.round(vision.progress * 100);

  const [videoSize, setVideoSize] = useState({ width: 0, height: 0 });
  const [showAssistWarning, setShowAssistWarning] = useState(false);
  const [showManualFallback, setShowManualFallback] = useState(false);

  useEffect(() => {
    setShowAssistWarning(false);
    setShowManualFallback(false);

    if (!isRunning) return;

    const warningTimer = window.setTimeout(() => {
      setShowAssistWarning(true);
    }, 10000);

    const fallbackTimer = window.setTimeout(() => {
      setShowManualFallback(true);
    }, 25000);

    return () => {
      window.clearTimeout(warningTimer);
      window.clearTimeout(fallbackTimer);
    };
  }, [isRunning, country, tipoDocumento, lado]);

  const videoWidth =
    videoSize.width > 0 ? videoSize.width : (videoRef.current?.videoWidth ?? 0);
  const videoHeight =
    videoSize.height > 0
      ? videoSize.height
      : (videoRef.current?.videoHeight ?? 0);
  const fit = guide?.fit ?? NO_FIT;
  const fitVisible = isRunning && fit.state !== "unknown";
  const fitLabel =
    fit.state === "aligned"
      ? "Tamaño ideal"
      : fit.state === "too_far"
        ? `Acerca · ${fit.scalePercent}%`
        : `Aleja · ${fit.scalePercent}%`;
  const targetClassName = `document-guide-target${
    fit.state === "aligned"
      ? " is-aligned"
      : fit.closeness >= 0.8
        ? " is-near"
        : ""
  }`;
  const targetStyle = {
    left: `${GUIDE_TARGET_RECT.x1 * 100}%`,
    top: `${GUIDE_TARGET_RECT.y1 * 100}%`,
    width: `${(GUIDE_TARGET_RECT.x2 - GUIDE_TARGET_RECT.x1) * 100}%`,
    height: `${(GUIDE_TARGET_RECT.y2 - GUIDE_TARGET_RECT.y1) * 100}%`,
    "--guide-closeness": String(fit.closeness),
  } as CSSProperties;

  // Cuatro bandas alrededor del recuadro: mismo efecto de foco que la antigua
  // sombra de 9999px, pero sin rasterizar una capa gigante sobre el video.
  const dimBands = {
    top: {
      left: 0,
      top: 0,
      right: 0,
      height: `${GUIDE_TARGET_RECT.y1 * 100}%`,
    },
    bottom: {
      left: 0,
      bottom: 0,
      right: 0,
      height: `${(1 - GUIDE_TARGET_RECT.y2) * 100}%`,
    },
    left: {
      left: 0,
      top: `${GUIDE_TARGET_RECT.y1 * 100}%`,
      width: `${GUIDE_TARGET_RECT.x1 * 100}%`,
      height: `${(GUIDE_TARGET_RECT.y2 - GUIDE_TARGET_RECT.y1) * 100}%`,
    },
    right: {
      right: 0,
      top: `${GUIDE_TARGET_RECT.y1 * 100}%`,
      width: `${(1 - GUIDE_TARGET_RECT.x2) * 100}%`,
      height: `${(GUIDE_TARGET_RECT.y2 - GUIDE_TARGET_RECT.y1) * 100}%`,
    },
  } as const;
  const guideText = isRunning
    ? describeGuide(guide)
    : {
        message: isCapturing
          ? "Procesando la captura..."
          : "Preparando la cámara...",
        hint: isCapturing
          ? "Estamos validando la imagen con el servidor."
          : "En un momento podrás alinear el documento.",
      };

  const isWarningCode =
    guide?.code === "wrong_side" ||
    guide?.code === "wrong_document" ||
    guide?.code === "multiple_documents" ||
    guide?.code === "out_of_frame" ||
    guide?.code === "blurry" ||
    guide?.code === "dark" ||
    guide?.code === "bright" ||
    guide?.code === "glare";

  const messageStateClass = isCapturing
    ? " is-capturing"
    : guide?.code === "ready"
      ? " is-ready"
      : isWarningCode
        ? " is-warning"
        : "";

  if (!guideSupported) {
    return <>{fallback}</>;
  }

  return (
    <section
      className={`document-guide${modal ? " document-guide--modal" : ""}`}
      role={modal ? "dialog" : undefined}
      aria-modal={modal ? true : undefined}
      aria-label="Guía para capturar el documento"
    >
      <div
        className={`document-guide-frame${isRunning || isCapturing ? "" : " is-offscreen"}`}
        style={
          videoWidth > 0 && videoHeight > 0
            ? { aspectRatio: `${videoWidth} / ${videoHeight}` }
            : undefined
        }
      >
        <video
          ref={videoRef}
          className="document-guide-video"
          muted
          playsInline
          autoPlay
          onLoadedMetadata={(event) => {
            const video = event.currentTarget;
            setVideoSize({
              width: video.videoWidth,
              height: video.videoHeight,
            });
          }}
        />
        {(isRunning || isCapturing) && (
          <>
            <div className="document-guide-overlay" aria-hidden="true">
              <div className="document-guide-dim">
                <span style={dimBands.top} />
                <span style={dimBands.bottom} />
                <span style={dimBands.left} />
                <span style={dimBands.right} />
              </div>
              <div className={targetClassName} style={targetStyle} />
              {fitVisible && (
                <div
                  className={`document-guide-fit${
                    fit.state === "aligned" ? " is-aligned" : ""
                  }`}
                  aria-hidden="true"
                >
                  {fitLabel}
                </div>
              )}
            </div>
            <div className="document-guide-badge">
              {isCapturing
                ? "Procesando..."
                : orientationMode === "horizontal"
                  ? "Guía activa · Horizontal"
                  : "Guía activa"}
            </div>
            {isRunning && (showAssistWarning || (detectionOnly && showManualFallback)) && (
              <div className="document-guide-fallback" role="status" aria-live="polite">
                {detectionOnly && showManualFallback ? (
                  <>
                    <span>¿No se detecta automáticamente?</span>
                    <button
                      type="button"
                      className="document-guide-fallback-btn"
                      onClick={captureNow}
                    >
                      Capturar manualmente
                    </button>
                  </>
                ) : (
                  <span>
                    ¿Problemas para detectar? Busca buena luz, fondo liso y evita reflejos.
                  </span>
                )}
              </div>
            )}
            <div
              className={`document-guide-message${messageStateClass}`}
              role="status"
              aria-live="polite"
            >
              <strong>{guideText.message}</strong>
              <span>{guideText.hint}</span>
            </div>
          </>
        )}
      </div>

      {isPreparing && (
        <section className="document-guide-card" aria-live="polite">
          <div className="document-guide-loading">
            <Spinner color="primary" />
            <div>
              <p className="document-guide-title">
                {isModelDownloading
                  ? "Descargando el modelo..."
                  : isModelInitializing
                    ? "Preparando el motor de visión..."
                    : "Preparando la cámara..."}
              </p>

              {(isModelDownloading || isModelInitializing) && (
                <div
                  className="document-guide-progress"
                  role="progressbar"
                  aria-label="Carga del modelo de documentos"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={
                    isModelDownloading ? progressPercent : undefined
                  }
                >
                  <div
                    className={`document-guide-progress-fill${
                      isModelInitializing ? " is-indeterminate" : ""
                    }`}
                    style={
                      isModelDownloading
                        ? { width: `${progressPercent}%` }
                        : undefined
                    }
                  />
                </div>
              )}

              <p className="document-guide-hint">
                {isModelDownloading
                  ? `${progressPercent}% · ${modelSizeLabel(country)} · Solo se descarga una vez.`
                  : isModelInitializing
                    ? "El modelo ya está descargado, estamos activando la detección."
                    : "En un momento podrás alinear el documento."}
              </p>
            </div>
          </div>
        </section>
      )}

      {isError && (
        <section
          className="document-guide-card document-guide-error"
          role="alert"
        >
          <h3 className="document-guide-title">No pudimos iniciar la guía</h3>
          <p className="document-guide-text">
            {error ?? "Ocurrió un problema con el modelo o con la cámara."}
          </p>
          {phase === "error" && (
            <div className="document-guide-actions">
              <button
                type="button"
                className="document-guide-primary"
                onClick={retry}
              >
                Reintentar
              </button>
            </div>
          )}
        </section>
      )}

      {!detectionOnly && isRunning && checklist.length > 0 && (
        <ul className="document-guide-checklist" aria-label="Campos detectados">
          {checklist.map((item) => (
            <li
              key={item.label}
              className={`${item.detected ? "is-detected" : ""}${
                item.required ? " is-required" : ""
              }`}
            >
              <span aria-hidden="true">{item.detected ? "✓" : "·"}</span>
              {item.displayName}
            </li>
          ))}
        </ul>
      )}

      {!detectionOnly && isRunning && (
        <div className="document-guide-actions">
          <button
            type="button"
            className="document-guide-primary"
            onClick={captureNow}
          >
            Capturar ahora
          </button>
        </div>
      )}

      {!detectionOnly && isRunning && (
        <p className="document-guide-meta">
          {provider ? `Motor: ${provider}` : "Motor: —"}
          {inferenceMs !== null ? ` · ${inferenceMs} ms/frame` : ""}
          {` · muestreo ${sampleIntervalMs} ms`}
        </p>
      )}
    </section>
  );
};
