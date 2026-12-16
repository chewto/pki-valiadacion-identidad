import { describe, expect, it } from "vitest";
import {
  GUIDE_FRAME_INTERVAL_MS,
  GUIDE_MODERATE_DELAY_MS,
  GUIDE_SLOW_DELAY_MS,
  guideFrameDelay,
  guideRetryDelay,
} from "./document-guide-pacing";

describe("document-guide pacing", () => {
  it("mantiene el ritmo normal aunque el servidor responda muy rápido", () => {
    expect(guideFrameDelay(0)).toBe(GUIDE_FRAME_INTERVAL_MS);
    expect(guideFrameDelay(700)).toBe(GUIDE_FRAME_INTERVAL_MS);
  });

  it("espera más cuando la respuesta es lenta", () => {
    expect(guideFrameDelay(701)).toBe(GUIDE_MODERATE_DELAY_MS);
    expect(guideFrameDelay(1500)).toBe(GUIDE_MODERATE_DELAY_MS);
    expect(guideFrameDelay(1501)).toBe(GUIDE_SLOW_DELAY_MS);
  });

  it("no permite que un reintento o cooldown programen una petición más rápida", () => {
    expect(guideRetryDelay(0)).toBe(GUIDE_FRAME_INTERVAL_MS);
    expect(guideRetryDelay(200)).toBe(GUIDE_FRAME_INTERVAL_MS);
    expect(guideRetryDelay(GUIDE_SLOW_DELAY_MS)).toBe(GUIDE_SLOW_DELAY_MS);
  });
});
