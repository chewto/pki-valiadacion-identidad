/**
 * Ritmo mínimo de la guía en el servidor. El análisis se espacia aunque la
 * respuesta llegue rápido; una respuesta lenta nunca acelera la siguiente
 * petición.
 */
export const GUIDE_FRAME_INTERVAL_MS = 1500;
export const GUIDE_MODERATE_DELAY_MS = 2000;
export const GUIDE_SLOW_DELAY_MS = 2500;

export const guideFrameDelay = (roundTripMs: number): number => {
  if (roundTripMs > 1500) return GUIDE_SLOW_DELAY_MS;
  if (roundTripMs > 700) return GUIDE_MODERATE_DELAY_MS;
  return GUIDE_FRAME_INTERVAL_MS;
};

/**
 * Cualquier espera explícita —cooldown de captura, reintento o Retry-After—
 * respeta el mismo mínimo de análisis.
 */
export const guideRetryDelay = (delayMs: number): number =>
  Math.max(GUIDE_FRAME_INTERVAL_MS, delayMs);
