import { type CSSProperties } from "react";
import { Spinner } from "reactstrap";
import {
  describeServerGuide,
  useServerDocumentGuide,
} from "../../nucleo/hooks/use-server-document-guide";
import { GUIA_ORIENTACION_BLOQUEADA } from "../../nucleo/hooks/use-guia-orientacion";
import type { GuideDetectionResult } from "../../nucleo/vision/document-guide.types";
import { GuiaCamaraCompleta } from "./guia-camara-completa";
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
    orientationBlocked,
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
  const showTarget = (isRunning || isCapturing) && !orientationBlocked;
  const isValidTarget = isCapturing || guide?.canCapture === true;

  const targetStyle = {
    left: `${(target?.x1 ?? 0.06) * 100}%`,
    top: `${(target?.y1 ?? 0.08) * 100}%`,
    width: `${((target?.x2 ?? 0.94) - (target?.x1 ?? 0.06)) * 100}%`,
    height: `${((target?.y2 ?? 0.92) - (target?.y1 ?? 0.08)) * 100}%`,
  } as CSSProperties;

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

  const top = orientationBlocked ? (
    <div className="document-guide-message" role="status" aria-live="polite">
      <strong>{GUIA_ORIENTACION_BLOQUEADA.message}</strong>
      <span>{GUIA_ORIENTACION_BLOQUEADA.hint}</span>
    </div>
  ) : isError ? (
    <section className="document-guide-card document-guide-error" role="alert">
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
  ) : isPreparing ? (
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
  ) : (
    <div
      className="document-guide-message"
      role="status"
      aria-live="polite"
    >
      <strong>{guideText.message}</strong>
      <span>{guideText.hint}</span>
      {networkLabel && !isCapturing && networkStatus !== "online" && (
        <span>{networkLabel}: la vista previa sigue disponible.</span>
      )}
    </div>
  );

  return (
    <GuiaCamaraCompleta
      videoRef={videoRef}
      top={top}
      overlay={
        showTarget ? (
          <div
            className={`document-guide-target${
              isValidTarget ? " is-valid" : ""
            }`}
            style={targetStyle}
          />
        ) : null
      }
    />
  );
};
