import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getGuideProfile, isDocumentGuideEnabled } from "../vision/document-model.config";
import {
  GUIDE_THRESHOLDS,
  type GuideSide,
} from "../vision/document-model.config";
import { buildGuideState, getFieldChecklist, type FieldChecklistItem, type GuideState } from "../vision/document-guide";
import {
  ensureDocumentVision,
  getDocumentVisionSnapshot,
  retryDocumentVision,
  type DocumentVisionSession,
} from "../vision/document-vision.service";
import { useDocumentCamera } from "./use-document-camera";
import type { DocumentDetection } from "../vision/document-postprocess";
import { computeSampleDelay, computeSampleSize } from "../vision/document-frame";

export type DocumentGuidePhase =
  | "idle"
  | "loading"
  | "running"
  | "capturing"
  | "error"
  | "unavailable";

interface UseDocumentGuideOptions {
  country: string;
  tipoDocumento: string;
  lado: GuideSide;
  onCapture: (dataUrl: string) => void;
  /**
   * En el flujo real solo se muestra el video y la guía; omitir el checklist,
   * las detecciones crudas y los ms por frame evita renders y estado por frame.
   */
  reportDetails?: boolean;
}

export const useDocumentGuide = ({
  country,
  tipoDocumento,
  lado,
  onCapture,
  reportDetails = true,
}: UseDocumentGuideOptions) => {
  const camera = useDocumentCamera();
  const { start: startCamera, stop: stopCamera, capture, videoRef } = camera;

  const [phase, setPhase] = useState<DocumentGuidePhase>("idle");
  const [guide, setGuide] = useState<GuideState | null>(null);
  const [checklist, setChecklist] = useState<FieldChecklistItem[]>([]);
  const [detections, setDetections] = useState<DocumentDetection[]>([]);
  const [provider, setProvider] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [sampleIntervalMs, setSampleIntervalMs] = useState<number>(
    GUIDE_THRESHOLDS.inferenceIntervalMs
  );
  const [restartKey, setRestartKey] = useState(0);

  const loopRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stableSinceRef = useRef<number | null>(null);
  const capturingRef = useRef(false);
  const inferenceInFlightRef = useRef(false);
  const onCaptureRef = useRef(onCapture);
  onCaptureRef.current = onCapture;

  const profile = useMemo(
    () => getGuideProfile(country, tipoDocumento, lado),
    [country, tipoDocumento, lado]
  );

  const stopLoop = useCallback(() => {
    if (loopRef.current) {
      clearTimeout(loopRef.current);
      loopRef.current = null;
    }
  }, []);

  const captureNow = useCallback(() => {
    if (capturingRef.current) return;
    const dataUrl = capture();
    if (!dataUrl) return;
    capturingRef.current = true;
    stopLoop();
    stopCamera();
    setPhase("capturing");
    onCaptureRef.current(dataUrl);
  }, [capture, stopCamera, stopLoop]);

  const retry = useCallback(() => {
    stopLoop();
    capturingRef.current = false;
    inferenceInFlightRef.current = false;
    stableSinceRef.current = null;
    setGuide(null);
    setChecklist([]);
    setDetections([]);
    setError(null);

    if (getDocumentVisionSnapshot().phase === "error") {
      void retryDocumentVision()?.catch(() => {
        // El error se refleja en el estado compartido al montar de nuevo.
      });
    }

    setRestartKey((value) => value + 1);
  }, [stopLoop]);

  useEffect(() => {
    if (!isDocumentGuideEnabled()) {
      setPhase("idle");
      return;
    }

    if (!profile) {
      setPhase("unavailable");
      setError(
        "La guía con modelo no está disponible para este tipo de documento."
      );
      return;
    }

    let cancelled = false;
    let consecutiveFrameErrors = 0;

    const finishWithError = (message: string) => {
      if (cancelled) return;
      // Evita que el `finally` del frame en curso reprograme el bucle después
      // de detener la cámara.
      cancelled = true;
      stopLoop();
      setPhase("error");
      setError(message);
      stopCamera();
    };

    const start = async () => {
      setPhase("loading");
      setError(null);
      setGuide(null);
      setDetections([]);
      setChecklist([]);
      setProvider(null);
      capturingRef.current = false;
      stableSinceRef.current = null;

      let session: DocumentVisionSession;
      try {
        // La descarga puede haber empezado al iniciar la validación; aquí solo
        // se espera a que el detector compartido esté listo.
        session = await ensureDocumentVision(country);
      } catch (visionError) {
        if (cancelled) return;
        const visionState = getDocumentVisionSnapshot();
        setPhase(visionState.error ? "error" : "unavailable");
        setError(
          visionError instanceof Error
            ? visionError.message
            : visionState.error ??
                "No se pudo cargar el modelo para la guía del documento."
        );
        return;
      }

      if (cancelled) return;

      if (session.country !== country) {
        finishWithError(
          "El país cambió durante la carga del modelo. Inténtalo de nuevo."
        );
        return;
      }

      const detector = session.client;
      setProvider(session.provider);

      const cameraStarted = await startCamera();
      if (!cameraStarted) {
        finishWithError(
          "No pudimos abrir la cámara. Revisa los permisos del navegador e inténtalo de nuevo."
        );
        return;
      }
      if (cancelled) return;

      setPhase("running");

      const scheduleNext = (cycleMs: number) => {
        if (cancelled || capturingRef.current) return;

        const delay = computeSampleDelay(
          cycleMs,
          GUIDE_THRESHOLDS.inferenceIntervalMs,
          GUIDE_THRESHOLDS.maxInferenceIntervalMs
        );

        if (reportDetails) {
          setSampleIntervalMs(delay);
        }

        loopRef.current = setTimeout(() => {
          void runFrame();
        }, delay);
      };

      const runFrame = async () => {
        if (
          cancelled ||
          capturingRef.current ||
          inferenceInFlightRef.current
        ) {
          return;
        }
        const video = videoRef.current;
        if (!video || video.readyState < 2 || video.videoWidth === 0) {
          scheduleNext(0);
          return;
        }
        if (typeof document !== "undefined" && document.hidden) {
          scheduleNext(GUIDE_THRESHOLDS.inferenceIntervalMs);
          return;
        }

        inferenceInFlightRef.current = true;
        const cycleStartedAt = performance.now();

        try {
          // Se reduce el snapshot al tamaño de entrada del modelo para que la
          // copia desde el video y el readback no compitan con el compositor.
          const sample = computeSampleSize(
            video.videoWidth,
            video.videoHeight,
            session.inputSize
          );
          let bitmap: ImageBitmap;
          try {
            bitmap = sample
              ? await createImageBitmap(video, {
                  resizeWidth: sample.width,
                  resizeHeight: sample.height,
                  resizeQuality: "medium",
                })
              : await createImageBitmap(video);
          } catch {
            // Navegadores sin soporte de resize en createImageBitmap.
            bitmap = await createImageBitmap(video);
          }

          if (cancelled) {
            bitmap.close();
            return;
          }

          const result = await detector.detect(
            bitmap,
            GUIDE_THRESHOLDS.confidence,
            GUIDE_THRESHOLDS.iou
          );
          if (!result || cancelled) return;
          consecutiveFrameErrors = 0;

          if (reportDetails) {
            setInferenceMs(Math.round(result.inferenceMs));
            setDetections(result.detections);
            setChecklist(getFieldChecklist(profile, result.detections));
          }

          const nextGuide = buildGuideState({
            country,
            tipoDocumento,
            side: lado,
            detections: result.detections,
            profile,
            quality: result.quality,
            frameWidth: result.width,
            frameHeight: result.height,
          });
          setGuide(nextGuide);

          if (nextGuide.canCapture) {
            if (stableSinceRef.current === null) {
              stableSinceRef.current = Date.now();
            } else if (
              Date.now() - stableSinceRef.current >=
              GUIDE_THRESHOLDS.stableMs
            ) {
              captureNow();
            }
          } else {
            stableSinceRef.current = null;
          }
        } catch (frameError) {
          if (cancelled) return;
          consecutiveFrameErrors += 1;
          const message =
            frameError instanceof Error
              ? frameError.message
              : "No se pudo analizar el frame.";
          if (consecutiveFrameErrors >= 3) {
            finishWithError(message);
          } else {
            setError(message);
          }
        } finally {
          inferenceInFlightRef.current = false;
          scheduleNext(performance.now() - cycleStartedAt);
        }
      };

      void runFrame();
    };

    void start();

    return () => {
      // El detector es compartido y sobrevive al desmontaje (anverso → reverso).
      cancelled = true;
      stopLoop();
      stopCamera();
    };
  }, [
    country,
    tipoDocumento,
    lado,
    profile,
    restartKey,
    startCamera,
    stopCamera,
    stopLoop,
    videoRef,
    captureNow,
    reportDetails,
  ]);

  return {
    phase,
    guide,
    checklist,
    detections,
    provider,
    error,
    inferenceMs,
    sampleIntervalMs,
    videoRef,
    cameraStatus: camera.status,
    cameraError: camera.error,
    captureNow,
    retry,
  };
};
