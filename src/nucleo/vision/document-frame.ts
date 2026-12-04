export interface SampleSize {
  width: number;
  height: number;
}

/**
 * Calcula el tamaño con el que se toma el snapshot para inferencia. No amplía
 * la imagen de origen: si el video ya es más pequeño que `maxSide` se mantiene.
 * Se conserva la relación de aspecto para que las cajas normalizadas del
 * overlay sigan siendo válidas sobre el video completo.
 */
export const computeSampleSize = (
  sourceWidth: number,
  sourceHeight: number,
  maxSide: number
): SampleSize | null => {
  if (sourceWidth <= 0 || sourceHeight <= 0 || maxSide <= 0) return null;

  const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight));

  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  };
};

/**
 * Espera entre inferencias. Mantiene el ciclo de trabajo por debajo de ~33 %
 * para que el compositor del video tenga margen suficiente en móviles y el
 * preview no se entrecorte. Se adapta a lo que tarde el frame anterior.
 */
export const computeSampleDelay = (
  cycleMs: number,
  minMs: number,
  maxMs: number
): number => {
  const safeMin = Math.max(0, minMs);
  const safeMax = Math.max(safeMin, maxMs);

  if (!Number.isFinite(cycleMs) || cycleMs <= 0) {
    return Math.round(safeMin);
  }

  return Math.round(
    Math.min(safeMax, Math.max(safeMin, cycleMs * 2))
  );
};
