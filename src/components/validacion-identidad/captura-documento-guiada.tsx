import { Suspense, lazy } from "react";
import { Spinner } from "reactstrap";
import { getDocumentGuideEngine } from "../../nucleo/vision/document-model.config";
import type { GuideDetectionResult } from "../../nucleo/vision/document-guide.types";
import { CapturaDocumentoGuiadaServidor } from "./captura-documento-guiada.server";

interface Props {
  country: string;
  tipoDocumento: string;
  lado: "anverso" | "reverso";
  onCapture: (dataUrl: string, detection?: GuideDetectionResult) => void;
  onUnavailable?: () => void;
  detectionOnly?: boolean;
}

/**
 * El motor local se carga solo cuando se pide de forma explicita. En el flujo
 * normal el chunk de ONNX Runtime y su worker ni siquiera se solicitan.
 */
const CapturaDocumentoGuiadaLocal = lazy(() =>
  import("./captura-documento-guiada.local").then((module) => ({
    default: module.CapturaDocumentoGuiada,
  }))
);

export const CapturaDocumentoGuiada: React.FC<Props> = (props) => {
  if (getDocumentGuideEngine() === "server") {
    return (
      <CapturaDocumentoGuiadaServidor
        {...props}
        onCapture={(dataUrl, detection) => props.onCapture(dataUrl, detection)}
      />
    );
  }

  return (
    <Suspense
      fallback={
        <section className="document-guide-card" aria-live="polite">
          <div className="document-guide-loading">
            <Spinner color="primary" />
            <p className="document-guide-title">Preparando la guía local...</p>
          </div>
        </section>
      }
    >
      <CapturaDocumentoGuiadaLocal
        country={props.country}
        tipoDocumento={props.tipoDocumento}
        lado={props.lado}
        onCapture={props.onCapture}
        detectionOnly={props.detectionOnly}
      />
    </Suspense>
  );
};
