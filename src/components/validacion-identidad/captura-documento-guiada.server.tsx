import { type CSSProperties } from "react";
import { Spinner } from "reactstrap";
import {
  describeServerGuide,
  useServerDocumentGuide,
} from "../../nucleo/hooks/use-server-document-guide";
import type { GuideDetectionResult } from "../../nucleo/vision/document-guide.types";
import "@styles/documento-guia.css";

interface Props {
  country: string;
  tipoDocumento: string;
  lado: "anverso" | "reverso";
  onCapture: (dataUrl: string, detection: GuideDetectionResult) => void;
  onUnavailable?: () => void;
  detectionOnly?: boolean;
}

export const CapturaDocumentoGuiadaServidor: React.FC<Props> = ({
  country,
  tipoDocumento,
  lado,
  onCapture,
  onUnavailable,
}) => {
  const {
    phase,
    guide,
    target,
    networkStatus,
    error,
    videoRef,
    retry,
  } = useServerDocumentGuide({
    country,
    tipoDocumento,
    lado,
    onCapture,
    onUnavailable,
  });

  const isRunning = phase === "running";
  const isCapturing = phase === "capturing";
  const isError = phase === "error" || phase === "unavailable";
  const isPreparing = !isRunning && !isCapturing && !isError;
  const isUnavailable = phase === "unavailable";

  const fit = guide?.fit;
  const fitVisible = isRunning && fit && fit.state !== "unknown";
  const targetClassName = `document-guide-target${
    fit?.state === "aligned"
      ? " is-aligned"
      : fit && fit.closeness >= 0.8
        ? " is-near"
        : ""
  }`;
  const targetStyle = {
    left: `${(target?.x1 ?? 0.06) * 100}%`,
    top: `${(target?.y1 ?? 0.08) * 100}%`,
    width: `${((target?.x2 ?? 0.94) - (target?.x1 ?? 0.06)) * 100}%`,
    height: `${((target?.y2 ?? 0.92) - (target?.y1 ?? 0.08)) * 100}%`,
    "--guide-closeness": String(fit?.closeness ?? 0),
  } as CSSProperties;
  const fitLabel = fit
    ? fit.state === "aligned"
      ? "Tamaño ideal"
      : fit.state === "too_far"
        ? `Acerca · ${fit.scalePercent}%`
        : `Aleja · ${fit.scalePercent}%`
    : "";

  const guideText = isCapturing
    ? {
        message: "Validando la captura...",
        hint: "Estamos confirmando el documento antes de continuar.",
      }
    : describeServerGuide(guide?.code ?? null, networkStatus);
  const networkLabel =
    networkStatus === "slow"
      ? "Conexión lenta"
      : networkStatus === "offline"
        ? "Reconectando guía"
        : null;

  return (
    <section className="document-guide" aria-label="Guía para capturar el documento">
      <div className={`document-guide-frame${isRunning || isCapturing ? "" : " is-offscreen"}`}>
        <video
          ref={videoRef}
          className="document-guide-video"
          muted
          playsInline
          autoPlay
        />
        {(isRunning || isCapturing) && (
          <>
            <div className="document-guide-overlay" aria-hidden="true">
              {(guide?.containerBoxes ?? []).map((box, index) => (
                <div
                  key={`${box.label}-${index}`}
                  className={`document-guide-box${
                    guide?.code === "ready" ? " is-ready" : ""
                  }`}
                  style={{
                    left: `${box.box.x1 * 100}%`,
                    top: `${box.box.y1 * 100}%`,
                    width: `${(box.box.x2 - box.box.x1) * 100}%`,
                    height: `${(box.box.y2 - box.box.y1) * 100}%`,
                  }}
                />
              ))}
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
            <div className={`document-guide-badge${networkLabel ? " is-slow" : ""}`}>
              {isCapturing ? "Validando..." : networkLabel ?? "Guía activa"}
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
                {phase === "connecting"
                  ? "Conectando con la guía..."
                  : "Preparando la cámara..."}
              </p>
              <p className="document-guide-hint">
                La detección se realiza en el servidor. No se descarga ningún
                modelo en este dispositivo.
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
          <h3 className="document-guide-title">
            {isUnavailable
              ? "La guía no está disponible para este documento"
              : "No pudimos continuar con la guía"}
          </h3>
          <p className="document-guide-text">
            {error ?? "Ocurrió un problema al consultar la guía del documento."}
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
            guide?.code === "ready" && !isCapturing ? " is-ready" : ""
          }`}
          role="status"
          aria-live="polite"
        >
          <strong>{guideText.message}</strong>
          <span>{guideText.hint}</span>
          {networkLabel && !isCapturing && networkStatus !== "online" && (
            <span>{networkLabel}: la vista previa sigue disponible.</span>
          )}
        </div>
      )}
    </section>
  );
};
