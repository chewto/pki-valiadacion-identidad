import { useCallback, useEffect, useRef, useState } from "react";
import { isDocumentGuideEnabled } from "../vision/document-model.config";
import {
  GUIDE_FRAME_INTERVAL_MS,
  guideFrameDelay,
  guideRetryDelay,
} from "../vision/document-guide-pacing";
import { useDocumentCamera } from "./use-document-camera";
import { useGuiaOrientacion } from "./use-guia-orientacion";
import {
  DocumentGuideError,
  createDocumentGuideSession,
  requestDocumentGuideFrame,
  submitDocumentGuideCapture,
} from "../vision/document-guide.server";
import type {
  GuideDetectionResult,
  ServerGuideCode,
  ServerGuideFrame,
  ServerGuideSession,
} from "../vision/document-guide.types";

export type ServerGuidePhase =
  | "idle"
  | "starting"
  | "connecting"
  | "running"
  | "capturing"
  | "error"
  | "unavailable";

export type GuideNetworkStatus = "online" | "slow" | "offline";

interface UseServerDocumentGuideOptions {
  country: string;
  tipoDocumento: string;
  lado: "anverso" | "reverso";
  onCapture: (dataUrl: string, detection: GuideDetectionResult) => void;
  onUnavailable?: () => void;
}

interface GuideSettings {
  longEdge: number;
  quality: number;
  intervalMs: number;
}

const INITIAL_LONG_EDGE = 640;
const INITIAL_QUALITY = 0.65;
const MAX_FRAME_TIMEOUT_MS = 12_000;
const MAX_CAPTURE_TIMEOUT_MS = 60_000;
const MAX_CONSECUTIVE_FRAME_FAILURES = 4;

const GUIDE_MESSAGES: Record<
  ServerGuideCode | "not_stable" | "offline" | "slow",
  { message: string; hint: string }
> = {
  no_document: {
    message: "Coloca el documento dentro del marco.",
    hint: "Muestra el documento completo, sin taparlo con los dedos.",
  },
  wrong_side: {
    message: "Muestra el lado correcto del documento.",
    hint: "Voltea el documento para que coincida con el lado que necesitamos.",
  },
  wrong_document: {
    message: "Este documento no coincide con el que necesitamos.",
    hint: "Verifica el tipo de documento seleccionado.",
  },
  multiple_documents: {
    message: "Muestra solo un documento.",
    hint: "Retira otros documentos o tarjetas de la vista.",
  },
  out_of_frame: {
    message: "Muestra todo el documento.",
    hint: "Acércalo un poco sin cortar los bordes.",
  },
  too_far: {
    message: "Acerca el documento.",
    hint: "Acércalo hasta que ocupe el recuadro.",
  },
  too_close: {
    message: "Aleja un poco el documento.",
    hint: "Aléjalo para que quepa completo dentro del recuadro.",
  },
  off_center: {
    message: "Centra el documento.",
    hint: "Alinea el documento con el recuadro.",
  },
  blurry: {
    message: "La imagen está borrosa.",
    hint: "Mantén el pulso firme y procura enfocar el documento.",
  },
  dark: {
    message: "Hay poca luz.",
    hint: "Busca una zona mejor iluminada y evita el contraluz.",
  },
  bright: {
    message: "Hay demasiada luz.",
    hint: "Evita la luz directa sobre el documento.",
  },
  glare: {
    message: "Evita los reflejos.",
    hint: "Inclina un poco el documento o cambia la fuente de luz.",
  },
  ready: {
    message: "Perfecto, no muevas.",
    hint: "Tamaño y encuadre correctos. Capturaremos la foto automáticamente.",
  },
  not_stable: {
    message: "Mantén el documento quieto.",
    hint: "Estamos confirmando el encuadre antes de capturar.",
  },
  slow: {
    message: "Conexión lenta.",
    hint: "Mantén el documento en el marco; la guía se actualizará en cuanto pueda.",
  },
  offline: {
    message: "Sin conexión con la guía.",
    hint: "Revisa tu conexión. La vista previa seguirá disponible mientras reintentamos.",
  },
};

export const describeServerGuide = (
  code: ServerGuideCode | "not_stable" | null,
  networkStatus: GuideNetworkStatus
): { message: string; hint: string } => {
  if (code) return GUIDE_MESSAGES[code];
  if (networkStatus === "offline") return GUIDE_MESSAGES.offline;
  if (networkStatus === "slow") return GUIDE_MESSAGES.slow;
  return {
    message: "Preparando la cámara...",
    hint: "En un momento podrás alinear el documento.",
  };
};

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });

export const useServerDocumentGuide = ({
  country,
  tipoDocumento,
  lado,
  onCapture,
  onUnavailable,
}: UseServerDocumentGuideOptions) => {
  const camera = useDocumentCamera();
  const orientationBlocked = useGuiaOrientacion();
  const {
    start: startCamera,
    stop: stopCamera,
    capturePreview,
    capturePayload,
    videoRef,
    status: cameraStatus,
    error: cameraError,
  } = camera;

  const [phase, setPhase] = useState<ServerGuidePhase>("idle");
  const [guide, setGuide] = useState<ServerGuideFrame | null>(null);
  const [target, setTarget] = useState<ServerGuideSession["target"] | null>(null);
  const [networkStatus, setNetworkStatus] = useState<GuideNetworkStatus>("online");
  const [error, setError] = useState<string | null>(null);
  const [restartKey, setRestartKey] = useState(0);

  const onCaptureRef = useRef(onCapture);
  const onUnavailableRef = useRef(onUnavailable);
  onCaptureRef.current = onCapture;
  onUnavailableRef.current = onUnavailable;

  const retry = useCallback(() => {
    setRestartKey((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!isDocumentGuideEnabled()) {
      setPhase("idle");
      return;
    }

    // En horizontal no se envía nada al modelo. Al volver a vertical el
    // efecto se reinicia con una sesión nueva y las dimensiones actuales.
    if (orientationBlocked) {
      setPhase("idle");
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;
    let controller: AbortController | null = null;
    let session: ServerGuideSession | null = null;
    let token: string | null = null;
    let frameId = 0;
    let capturing = false;
    let consecutiveRejections = 0;
    let consecutiveFrameFailures = 0;
    let fastResponses = 0;
    let settings: GuideSettings = {
      longEdge: INITIAL_LONG_EDGE,
      quality: INITIAL_QUALITY,
      intervalMs: GUIDE_FRAME_INTERVAL_MS,
    };

    const clearTimer = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    };

    const requestWithTimeout = async <T,>(
      timeoutMs: number,
      action: (signal: AbortSignal) => Promise<T>
    ): Promise<T> => {
      const requestController = new AbortController();
      controller = requestController;
      const timeout = window.setTimeout(
        () => requestController.abort(),
        timeoutMs
      );
      try {
        return await action(requestController.signal);
      } finally {
        window.clearTimeout(timeout);
        if (controller === requestController) controller = null;
      }
    };

    const scheduleNext = (delayMs: number) => {
      if (cancelled || capturing) return;
      clearTimer();
      timerId = window.setTimeout(() => {
        timerId = null;
        void sendFrame();
      }, Math.max(0, delayMs));
    };

    const lowerSettings = () => {
      if (!session) return;
      settings = {
        ...settings,
        longEdge: Math.max(session.frame.minLongEdge, settings.longEdge - 160),
        quality: Math.max(0.4, Number((settings.quality - 0.1).toFixed(2))),
      };
      fastResponses = 0;
    };

    const raiseSettings = () => {
      if (!session) return;
      if (settings.longEdge >= INITIAL_LONG_EDGE && settings.quality >= INITIAL_QUALITY) return;
      settings = {
        ...settings,
        longEdge: Math.min(INITIAL_LONG_EDGE, settings.longEdge + 160),
        quality: Math.min(INITIAL_QUALITY, Number((settings.quality + 0.05).toFixed(2))),
      };
      fastResponses = 0;
    };

    const stopEverything = () => {
      clearTimer();
      controller?.abort();
      controller = null;
      stopCamera();
      capturing = false;
    };

    const fail = (message: string) => {
      if (cancelled) return;
      clearTimer();
      controller?.abort();
      controller = null;
      setNetworkStatus("offline");
      setError(message);
      setPhase("error");
      stopCamera();
    };

    const validateCapture = async () => {
      if (cancelled || capturing || !session || !token) return;
      capturing = true;
      clearTimer();
      setPhase("capturing");
      setNetworkStatus("online");

      const payload = await capturePayload(1600, 0.85);
      // La orientación pudo cambiar mientras se preparaba la foto: el efecto
      // ya canceló la guía y no se debe enviar esta captura.
      if (cancelled) return;
      if (!payload) {
        capturing = false;
        setPhase("running");
        scheduleNext(GUIDE_FRAME_INTERVAL_MS);
        return;
      }

      try {
        const result = await requestWithTimeout(
          MAX_CAPTURE_TIMEOUT_MS,
          (signal) =>
            submitDocumentGuideCapture(
              session!.sessionId,
              token!,
              payload.blob,
              signal
            )
        );
        if (cancelled) return;

        if (result.accepted) {
          stopCamera();
          onCaptureRef.current(payload.dataUrl, result.detection);
          return;
        }

        token = result.guideToken;
        consecutiveRejections += 1;
        setGuide((previous) =>
          previous
            ? {
                ...previous,
                code: result.code,
                canCapture: false,
                fit: result.fit,
                documentBox: result.documentBox,
              }
            : previous
        );

        if (consecutiveRejections >= session.capture.maxConsecutiveRejections) {
          fail("No pudimos validar la captura. Acomoda el documento e inténtalo de nuevo.");
          return;
        }

        capturing = false;
        setPhase("running");
        scheduleNext(guideRetryDelay(session.capture.cooldownMs));
      } catch (captureError) {
        if (cancelled) return;
        const guideError =
          captureError instanceof DocumentGuideError
            ? captureError
            : new DocumentGuideError("network", "No se pudo validar la captura.");
        capturing = false;
        if (guideError.code === "aborted") {
          fail("La validación de la captura tardó demasiado. Inténtalo de nuevo.");
          return;
        }
        fail(
          guideError.status === 413
            ? "La imagen capturada es demasiado grande para el servidor."
            : "No pudimos validar la captura en el servidor. Inténtalo de nuevo."
        );
      }
    };

    const sendFrame = async () => {
      if (cancelled || capturing || !session || !token) return;
      if (document.hidden) {
        scheduleNext(500);
        return;
      }

      const preview = await capturePreview(settings.longEdge, settings.quality);
      if (cancelled) return;
      if (!preview) {
        scheduleNext(300);
        return;
      }
      if (preview.size > session.frame.maxBytes) {
        lowerSettings();
        scheduleNext(0);
        return;
      }

      frameId += 1;
      const sentFrameId = frameId;
      const startedAt = performance.now();
      try {
        const result = await requestWithTimeout(MAX_FRAME_TIMEOUT_MS, (signal) =>
          requestDocumentGuideFrame(
            session!.sessionId,
            token!,
            sentFrameId,
            preview,
            signal
          )
        );
        if (cancelled) return;

        token = result.guideToken;
        consecutiveFrameFailures = 0;
        setNetworkStatus("online");
        setGuide(result);

        const roundTrip = performance.now() - startedAt;
        settings.intervalMs = guideFrameDelay(roundTrip);
        if (roundTrip > 1500) {
          lowerSettings();
          setNetworkStatus("slow");
        } else if (roundTrip > 700) {
          setNetworkStatus("slow");
          fastResponses = 0;
        } else {
          fastResponses += 1;
          if (fastResponses >= 3) raiseSettings();
        }

        if (result.canCapture) {
          void validateCapture();
          return;
        }
        scheduleNext(settings.intervalMs);
      } catch (frameError) {
        if (cancelled) return;
        const guideError =
          frameError instanceof DocumentGuideError
            ? frameError
            : new DocumentGuideError("network", "No se pudo consultar la guía.");
        consecutiveFrameFailures += 1;

        if (guideError.code === "document_guide_unavailable") {
          setPhase("unavailable");
          setError("Este documento no tiene guía disponible.");
          onUnavailableRef.current?.();
          return;
        }

        if (guideError.code === "aborted") {
          if (consecutiveFrameFailures >= MAX_CONSECUTIVE_FRAME_FAILURES) {
            fail("La conexión con la guía está tardando demasiado. Inténtalo de nuevo.");
            return;
          }
          setNetworkStatus("slow");
          scheduleNext(guideRetryDelay(400));
          return;
        }

        if (guideError.status === 413) {
          lowerSettings();
          setNetworkStatus("slow");
          scheduleNext(guideRetryDelay(200));
          return;
        }

        if (
          guideError.code === "guide_session_expired" ||
          guideError.status === 410
        ) {
          fail("La sesión de guía expiró. Inténtalo de nuevo.");
          return;
        }

        if (consecutiveFrameFailures >= MAX_CONSECUTIVE_FRAME_FAILURES) {
          fail(
            "No pudimos mantener la conexión con la guía. Revisa tu conexión e inténtalo de nuevo."
          );
          return;
        }

        setNetworkStatus(
          guideError.code === "guide_model_busy" ? "slow" : "offline"
        );
        const waitMs = guideRetryDelay(
          guideError.retryAfterMs ??
            Math.min(3000, 500 * 2 ** (consecutiveFrameFailures - 1))
        );
        scheduleNext(waitMs);
      }
    };

    const start = async () => {
      clearTimer();
      setPhase("starting");
      setError(null);
      setGuide(null);
      setTarget(null);
      setNetworkStatus("online");

      const cameraStarted = await startCamera();
      if (cancelled) return;
      if (!cameraStarted) {
        setPhase("error");
        setError(
          "No pudimos abrir la cámara. Revisa los permisos del navegador e inténtalo de nuevo."
        );
        return;
      }

      const video = videoRef.current;
      for (let attempt = 0; attempt < 50; attempt += 1) {
        if (cancelled) return;
        if (video && video.videoWidth > 0 && video.videoHeight > 0) break;
        await wait(100);
      }
      if (cancelled) return;
      if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
        setPhase("error");
        setError("La cámara no entregó una imagen válida.");
        stopCamera();
        return;
      }

      setPhase("connecting");
      try {
        session = await requestWithTimeout(MAX_FRAME_TIMEOUT_MS, (signal) =>
          createDocumentGuideSession(
            {
              country,
              documentType: tipoDocumento,
              side: lado,
              width: video.videoWidth,
              height: video.videoHeight,
            },
            signal
          )
        );
        if (cancelled) return;
        token = session.guideToken;
        setTarget(session.target);
        setPhase("running");
        scheduleNext(0);
      } catch (sessionError) {
        if (cancelled) return;
        const guideError =
          sessionError instanceof DocumentGuideError
            ? sessionError
            : new DocumentGuideError(
                "network",
                "No se pudo crear la sesión de guía."
              );
        if (guideError.code === "document_guide_unavailable") {
          setPhase("unavailable");
          setError("Este documento no tiene guía disponible.");
          onUnavailableRef.current?.();
          stopCamera();
          return;
        }
        setPhase("error");
        setError(
          guideError.code === "aborted"
            ? "La conexión con la guía tardó demasiado. Inténtalo de nuevo."
            : guideError.message
        );
        stopCamera();
      }
    };

    void start();

    return () => {
      cancelled = true;
      stopEverything();
    };
  }, [
    country,
    tipoDocumento,
    lado,
    restartKey,
    orientationBlocked,
    startCamera,
    stopCamera,
    capturePreview,
    capturePayload,
    videoRef,
  ]);

  return {
    phase,
    guide,
    target,
    networkStatus,
    error,
    videoRef,
    orientationBlocked,
    cameraStatus,
    cameraError,
    retry,
  };
};
