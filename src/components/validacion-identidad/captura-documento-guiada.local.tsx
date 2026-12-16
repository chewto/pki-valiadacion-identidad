import { type CSSProperties } from "react";
import { Spinner } from "reactstrap";
import {
  FALLBACK_MODEL_BYTES,
  getCountryModelFile,
  type GuideSide,
} from "../../nucleo/vision/document-model.config";
import { GUIDE_TARGET_RECT } from "../../nucleo/vision/document-fit";
import { useDocumentGuide } from "../../nucleo/hooks/use-document-guide";
import { useDocumentVision } from "../../nucleo/hooks/use-document-vision";
import { describeGuide } from "../../nucleo/vision/document-guide";
import { GUIA_ORIENTACION_BLOQUEADA } from "../../nucleo/hooks/use-guia-orientacion";
import { GuiaCamaraCompleta } from "./guia-camara-completa";
import "@styles/documento-guia.css";

interface Props {
  country: string;
  tipoDocumento: string;
  lado: GuideSide;
  onCapture: (dataUrl: string) => void;
  /**
   * Deja únicamente la cámara y los estados de carga/error. Oculta el checklist
   * de campos, el botón de captura manual y los datos del motor. La captura
   * automática sigue funcionando. La página de diagnóstico usa el modo completo
   * por defecto.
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
    orientationBlocked,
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
  const showTarget = (isRunning || isCapturing) && !orientationBlocked;
  const isValidTarget = isCapturing || guide?.canCapture === true;
  const isModelDownloading = vision.phase === "downloading";
  const isModelInitializing = vision.phase === "initializing";
  const progressPercent = Math.round(vision.progress * 100);

  const targetStyle = {
    left: `${GUIDE_TARGET_RECT.x1 * 100}%`,
    top: `${GUIDE_TARGET_RECT.y1 * 100}%`,
    width: `${(GUIDE_TARGET_RECT.x2 - GUIDE_TARGET_RECT.x1) * 100}%`,
    height: `${(GUIDE_TARGET_RECT.y2 - GUIDE_TARGET_RECT.y1) * 100}%`,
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

  const top = orientationBlocked ? (
    <div className="document-guide-message" role="status" aria-live="polite">
      <strong>{GUIA_ORIENTACION_BLOQUEADA.message}</strong>
      <span>{GUIA_ORIENTACION_BLOQUEADA.hint}</span>
    </div>
  ) : isError ? (
    <section className="document-guide-card document-guide-error" role="alert">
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
  ) : isPreparing ? (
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
              aria-valuenow={isModelDownloading ? progressPercent : undefined}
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
  ) : (
    <div
      className="document-guide-message"
      role="status"
      aria-live="polite"
    >
      <strong>{guideText.message}</strong>
      <span>{guideText.hint}</span>
    </div>
  );

  const bottom =
    !detectionOnly && isRunning ? (
      <>
        {checklist.length > 0 && (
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
        <div className="document-guide-actions">
          <button
            type="button"
            className="document-guide-primary"
            onClick={captureNow}
          >
            Capturar ahora
          </button>
        </div>
        <p className="document-guide-meta">
          {provider ? `Motor: ${provider}` : "Motor: —"}
          {inferenceMs !== null ? ` · ${inferenceMs} ms/frame` : ""}
        </p>
      </>
    ) : null;

  return (
    <GuiaCamaraCompleta
      videoRef={videoRef}
      top={top}
      bottom={bottom}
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
