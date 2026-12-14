import axios from "axios";
import api from "../api-urls/api";
import { URLS } from "../api-urls/urls";
import type {
  NormalizedBox,
  ServerGuideCaptureResult,
  ServerGuideCode,
  ServerGuideFit,
  ServerGuideFrame,
  ServerGuideSession,
  GuideDetectionResult,
} from "./document-guide.types";

export type DocumentGuideErrorCode =
  | "network"
  | "aborted"
  | "guide_model_busy"
  | "guide_session_expired"
  | "document_guide_unavailable"
  | "not_configured"
  | "invalid_response"
  | "http_error";

export class DocumentGuideError extends Error {
  readonly code: DocumentGuideErrorCode;
  readonly status: number | null;
  readonly retryAfterMs: number | null;

  constructor(
    code: DocumentGuideErrorCode,
    message: string,
    status: number | null = null,
    retryAfterMs: number | null = null
  ) {
    super(message);
    this.name = "DocumentGuideError";
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

const GUIDE_CODES: ReadonlySet<string> = new Set([
  "no_document",
  "wrong_side",
  "wrong_document",
  "multiple_documents",
  "out_of_frame",
  "too_far",
  "too_close",
  "off_center",
  "blurry",
  "dark",
  "bright",
  "glare",
  "ready",
]);

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;

const asNumber = (value: unknown, label: string): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new DocumentGuideError(
      "invalid_response",
      `El servidor devolvió un ${label} inválido.`
    );
  }
  return value;
};

const asString = (value: unknown, label: string): string => {
  if (typeof value !== "string" || !value) {
    throw new DocumentGuideError(
      "invalid_response",
      `El servidor devolvió un ${label} inválido.`
    );
  }
  return value;
};

const parseBox = (value: unknown, label: string): NormalizedBox => {
  const box = asRecord(value);
  if (!box) {
    throw new DocumentGuideError(
      "invalid_response",
      `El servidor devolvió un ${label} inválido.`
    );
  }
  return {
    x1: asNumber(box.x1, `${label}.x1`),
    y1: asNumber(box.y1, `${label}.y1`),
    x2: asNumber(box.x2, `${label}.x2`),
    y2: asNumber(box.y2, `${label}.y2`),
  };
};

const parseOptionalBox = (value: unknown): NormalizedBox | null =>
  value === null || value === undefined ? null : parseBox(value, "recuadro");

const parseCode = (value: unknown): ServerGuideCode => {
  if (typeof value !== "string" || !GUIDE_CODES.has(value)) {
    throw new DocumentGuideError(
      "invalid_response",
      "El servidor devolvió una instrucción desconocida."
    );
  }
  return value as ServerGuideCode;
};

const parseFit = (value: unknown): ServerGuideFit => {
  const fit = asRecord(value);
  const overflow = asRecord(fit?.overflow);
  if (!fit || !overflow) {
    throw new DocumentGuideError(
      "invalid_response",
      "El servidor devolvió un encaje inválido."
    );
  }
  const state = fit.state;
  if (state !== "unknown" && state !== "too_far" && state !== "too_close" && state !== "aligned") {
    throw new DocumentGuideError(
      "invalid_response",
      "El servidor devolvió un estado de encaje inválido."
    );
  }
  return {
    state,
    scaleRatio: asNumber(fit.scaleRatio, "scaleRatio"),
    scalePercent: asNumber(fit.scalePercent, "scalePercent"),
    closeness: asNumber(fit.closeness, "closeness"),
    tolerance: asNumber(fit.tolerance, "tolerance"),
    overflow: {
      left: asNumber(overflow.left, "overflow.left"),
      right: asNumber(overflow.right, "overflow.right"),
      top: asNumber(overflow.top, "overflow.top"),
      bottom: asNumber(overflow.bottom, "overflow.bottom"),
    },
  };
};

const parseContainerBoxes = (value: unknown): ServerGuideFrame["containerBoxes"] => {
  if (!Array.isArray(value)) {
    throw new DocumentGuideError(
      "invalid_response",
      "El servidor devolvió detecciones inválidas."
    );
  }
  return value.map((item) => {
    const record = asRecord(item);
    if (!record) {
      throw new DocumentGuideError(
        "invalid_response",
        "El servidor devolvió una detección inválida."
      );
    }
    return {
      label: asString(record.label, "etiqueta"),
      box: parseBox(record.box, "detección"),
    };
  });
};

const parseDetection = (value: unknown): GuideDetectionResult => {
  const detection = asRecord(value);
  if (!detection || typeof detection.documentoValido !== "boolean") {
    throw new DocumentGuideError(
      "invalid_response",
      "El servidor no devolvió el resultado de detección."
    );
  }
  return detection as unknown as GuideDetectionResult;
};

const parseGuideError = (error: unknown): DocumentGuideError => {
  if (error instanceof DocumentGuideError) return error;
  if (axios.isAxiosError(error)) {
    if (error.code === "ERR_CANCELED") {
      return new DocumentGuideError("aborted", "La petición fue cancelada.");
    }
    const response = error.response;
    const body = asRecord(response?.data);
    const code = typeof body?.code === "string" ? body.code : "http_error";
    const retryAfterHeader = response?.headers?.["retry-after"];
    const retryAfterSeconds = Number(retryAfterHeader);
    const retryAfterMs = Number.isFinite(retryAfterSeconds)
      ? Math.max(0, retryAfterSeconds * 1000)
      : null;
    const message =
      typeof body?.message === "string"
        ? body.message
        : "No se pudo completar la comunicación con la guía.";

    switch (code) {
      case "guide_model_busy":
        return new DocumentGuideError("guide_model_busy", message, response?.status ?? 503, retryAfterMs);
      case "guide_session_expired":
      case "invalid_guide_token":
      case "guide_session_mismatch":
        return new DocumentGuideError("guide_session_expired", message, response?.status ?? 410);
      case "document_guide_unavailable":
        return new DocumentGuideError("document_guide_unavailable", message, response?.status ?? 422);
      case "guide_not_configured":
        return new DocumentGuideError("not_configured", message, response?.status ?? 503);
      default:
        return new DocumentGuideError("http_error", message, response?.status ?? null, retryAfterMs);
    }
  }
  return new DocumentGuideError(
    "network",
    "No se pudo conectar con el servidor para guiar la captura."
  );
};

const throwGuideError = (error: unknown): never => {
  throw parseGuideError(error);
};

const parseSession = (value: unknown): ServerGuideSession => {
  const data = asRecord(value);
  const frame = asRecord(data?.frame);
  const capture = asRecord(data?.capture);
  if (!data || !frame || !capture) {
    throw new DocumentGuideError(
      "invalid_response",
      "La sesión de guía llegó incompleta."
    );
  }
  return {
    protocolVersion: asNumber(data.protocolVersion, "protocolVersion"),
    sessionId: asString(data.sessionId, "sessionId"),
    guideToken: asString(data.guideToken, "guideToken"),
    expiresAt: asNumber(data.expiresAt, "expiresAt"),
    target: parseBox(data.target, "objetivo"),
    stableMs: asNumber(data.stableMs, "stableMs"),
    modelVersion: asString(data.modelVersion, "modelVersion"),
    frame: {
      maxLongEdge: asNumber(frame.maxLongEdge, "frame.maxLongEdge"),
      minLongEdge: asNumber(frame.minLongEdge, "frame.minLongEdge"),
      maxBytes: asNumber(frame.maxBytes, "frame.maxBytes"),
      quality: asNumber(frame.quality, "frame.quality"),
    },
    capture: {
      maxConsecutiveRejections: asNumber(
        capture.maxConsecutiveRejections,
        "capture.maxConsecutiveRejections"
      ),
      cooldownMs: asNumber(capture.cooldownMs, "capture.cooldownMs"),
    },
  };
};

const parseFrame = (value: unknown): ServerGuideFrame => {
  const data = asRecord(value);
  if (!data) {
    throw new DocumentGuideError(
      "invalid_response",
      "El servidor devolvió un frame inválido."
    );
  }
  return {
    sessionId: asString(data.sessionId, "sessionId"),
    frameId: asNumber(data.frameId, "frameId"),
    code: parseCode(data.code),
    canCapture: data.canCapture === true,
    documentBox: parseOptionalBox(data.documentBox),
    containerBoxes: parseContainerBoxes(data.containerBoxes),
    fit: parseFit(data.fit),
    guideToken: asString(data.guideToken, "guideToken"),
    stableMs: asNumber(data.stableMs, "stableMs"),
  };
};

export interface CreateGuideSessionInput {
  country: string;
  documentType: string;
  side: "anverso" | "reverso";
  width: number;
  height: number;
}

export const createDocumentGuideSession = async (
  input: CreateGuideSessionInput,
  signal: AbortSignal
): Promise<ServerGuideSession> => {
  try {
    const response = await api.post(URLS.documentGuideSessions, input, { signal });
    return parseSession(response.data);
  } catch (error) {
    return throwGuideError(error);
  }
};

export const requestDocumentGuideFrame = async (
  sessionId: string,
  guideToken: string,
  frameId: number,
  image: Blob,
  signal: AbortSignal
): Promise<ServerGuideFrame> => {
  const form = new FormData();
  form.append("guideToken", guideToken);
  form.append("frameId", String(frameId));
  form.append("image", image, "frame.jpg");

  try {
    const response = await api.post(
      `${URLS.documentGuideSession(sessionId)}/frames`,
      form,
      { signal }
    );
    return parseFrame(response.data);
  } catch (error) {
    return throwGuideError(error);
  }
};

export const submitDocumentGuideCapture = async (
  sessionId: string,
  guideToken: string,
  image: Blob,
  signal: AbortSignal
): Promise<ServerGuideCaptureResult> => {
  const form = new FormData();
  form.append("guideToken", guideToken);
  form.append("image", image, "capture.jpg");

  try {
    const response = await api.post(
      `${URLS.documentGuideSession(sessionId)}/capture`,
      form,
      { signal }
    );
    const data = asRecord(response.data);
    if (!data) {
      throw new DocumentGuideError(
        "invalid_response",
        "El servidor devolvió una captura inválida."
      );
    }
    if (data.accepted === true) {
      return {
        accepted: true,
        detection: parseDetection(data.detection),
      };
    }
    if (data.accepted === false) {
      return {
        accepted: false,
        reason:
          data.reason === "not_stable"
            ? "not_stable"
            : parseCode(data.reason),
        code: parseCode(data.code),
        fit: parseFit(data.fit),
        documentBox: parseOptionalBox(data.documentBox),
        guideToken: asString(data.guideToken, "guideToken"),
      };
    }
    throw new DocumentGuideError(
      "invalid_response",
      "El servidor devolvió una respuesta de captura inválida."
    );
  } catch (error) {
    return throwGuideError(error);
  }
};
