export type ServerGuideCode =
  | "no_document"
  | "wrong_side"
  | "wrong_document"
  | "multiple_documents"
  | "out_of_frame"
  | "too_far"
  | "too_close"
  | "off_center"
  | "blurry"
  | "dark"
  | "bright"
  | "glare"
  | "ready";

export interface NormalizedBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface ServerGuideTarget extends NormalizedBox {}

export interface ServerGuideContainerBox {
  label: string;
  box: NormalizedBox;
}

export interface ServerGuideFit {
  state: "unknown" | "too_far" | "too_close" | "aligned";
  scaleRatio: number;
  scalePercent: number;
  closeness: number;
  tolerance: number;
  overflow: {
    left: number;
    right: number;
    top: number;
    bottom: number;
  };
}

export interface ServerGuideFramePolicy {
  maxLongEdge: number;
  minLongEdge: number;
  maxBytes: number;
  quality: number;
}

export interface ServerGuideSession {
  protocolVersion: number;
  sessionId: string;
  guideToken: string;
  expiresAt: number;
  target: ServerGuideTarget;
  stableMs: number;
  frame: ServerGuideFramePolicy;
  capture: {
    maxConsecutiveRejections: number;
    cooldownMs: number;
  };
  modelVersion: string;
}

export interface ServerGuideFrame {
  sessionId: string;
  frameId: number;
  code: ServerGuideCode;
  canCapture: boolean;
  documentBox: NormalizedBox | null;
  containerBoxes: ServerGuideContainerBox[];
  fit: ServerGuideFit;
  guideToken: string;
  stableMs: number;
}

export interface GuideDetectionResult {
  documentoValido: boolean;
  etiquetas?: string[];
  recortes?: Array<{
    etiqueta: string;
    recorte: { left: number; right: number; top: number; bottom: number };
  }>;
}

export interface ServerGuideCaptureAccepted {
  accepted: true;
  detection: GuideDetectionResult;
}

export interface ServerGuideCaptureRejected {
  accepted: false;
  reason: ServerGuideCode | "not_stable";
  code: ServerGuideCode;
  fit: ServerGuideFit;
  documentBox: NormalizedBox | null;
  guideToken: string;
}

export type ServerGuideCaptureResult =
  | ServerGuideCaptureAccepted
  | ServerGuideCaptureRejected;
