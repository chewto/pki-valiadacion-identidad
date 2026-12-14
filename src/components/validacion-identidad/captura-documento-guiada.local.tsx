import { useState, type CSSProperties } from "react";
import { Spinner } from "reactstrap";
import {
  FALLBACK_MODEL_BYTES,
  getCountryModelFile,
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
}

const modelSizeLabel = (country: string): string => {
  const fileName = getCountryModelFile(country)?.fileName;
  const bytes = fileName ? FALLBACK_MODEL_BYTES[fileName] : undefined;
  return typeof bytes === "number"
    ? `~${Math.round(bytes / 1_000_000)} MB`
    : "modelo";
};

export const CapturaDocumentoGuiada: React.FC<Props> = ({
  country,
  tipoDocumento,
  lado,
  onCapture,
  detectionOnly = false,
}) => {
  // Estado de la precarga que arrancó al iniciar la validación.
  const vision = useDocumentVision();
  const {
    phase,
    guide,
    checklist,
    provider,
    error,
    inferenceMs,
    videoRef,
    captureNow,
    retry,
  } = useDocumentGuide({
    country,
    tipoDocumento,
    lado,
    onCapture,
  });

  const isRunning = phase === "running";
  const isCapturing = phase === "capturing";
  const isError = phase === "error" || phase === "unavailable";
  const isPreparing = !isRunning && !isCapturing && !isError;
  const isModelDownloading = vision.phase === "downloading";
  const isModelInitializing = vision.phase === "initializing";
  const progressPercent = Math.round(vision.progress * 100);

  const [videoSize, setVideoSize] = useState({ width: 0, height: 0 });

  const videoWidth =
    videoSize.width > 0 ? videoSize.width : (videoRef.current?.videoWidth ?? 0);
  const videoHeight =
    videoSize.height > 0
      ? videoSize.height
      : (videoRef.current?.videoHeight ?? 0);
  const boxes = guide?.containerBoxes ?? [];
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

  return (
    <section className="document-guide" aria-label="Guía para capturar el documento">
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
              {boxes.map((box, index) =>
                videoWidth > 0 && videoHeight > 0 ? (
                  <div
                    key={`${box.label}-${index}`}
                    className={`document-guide-box${
                      guide?.code === "ready" ? " is-ready" : ""
                    }`}
                    style={{
                      left: `${(box.box.x1 / videoWidth) * 100}%`,
                      top: `${(box.box.y1 / videoHeight) * 100}%`,
                      width: `${((box.box.x2 - box.box.x1) / videoWidth) * 100}%`,
                      height: `${((box.box.y2 - box.box.y1) / videoHeight) * 100}%`,
                    }}
                  />
                ) : null
              )}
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
              {isCapturing ? "Procesando..." : "Guía activa"}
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
                    ? vision.source === "disk"
                      ? "Modelo guardado en este navegador"
                      : "Preparando el motor de visión..."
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
                    ? vision.source === "disk"
                      ? "El modelo se cargó desde este navegador; no se volvió a descargar."
                      : "El modelo ya está descargado, estamos activando la detección."
                    : "En un momento podrás alinear el documento."}
              </p>

              {(vision.storage === "memory" || vision.persisted === false) && (
                <p className="document-guide-hint">
                  No pudimos guardar el modelo en este navegador; si recargas la
                  página, se descargará de nuevo.
                </p>
              )}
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

      {(isRunning || isCapturing) && (
        <div
          className={`document-guide-message${
            guide?.code === "ready" ? " is-ready" : ""
          }`}
          role="status"
          aria-live="polite"
        >
          <strong>{guideText.message}</strong>
          <span>{guideText.hint}</span>
        </div>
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
        </p>
      )}
    </section>
  );
};
