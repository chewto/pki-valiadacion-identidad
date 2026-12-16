import { useEffect, useState } from "react";

/**
 * Mensaje que se muestra cuando la guía se pausa porque el teléfono está
 * girado. El modelo de documentos no debe recibir frames en horizontal: se
 * mantiene el teléfono vertical y el documento horizontal dentro del marco.
 */
export const GUIA_ORIENTACION_BLOQUEADA = {
  message: "Coloca el teléfono en vertical.",
  hint: "Mantén el teléfono en vertical y el documento en horizontal dentro del recuadro.",
} as const;

// Solo se bloquea en dispositivos táctiles. En escritorio la ventana puede
// estar en horizontal sin que la cámara esté girada.
const LANDSCAPE_TOUCH_QUERY = "(orientation: landscape) and (pointer: coarse)";

const readOrientationBlocked = (): boolean => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(LANDSCAPE_TOUCH_QUERY).matches;
};

export const useGuiaOrientacion = (): boolean => {
  const [blocked, setBlocked] = useState(readOrientationBlocked);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }

    const media = window.matchMedia(LANDSCAPE_TOUCH_QUERY);
    const update = () => setBlocked(media.matches);

    update();
    media.addEventListener("change", update);
    window.addEventListener("orientationchange", update);
    window.addEventListener("resize", update);

    return () => {
      media.removeEventListener("change", update);
      window.removeEventListener("orientationchange", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return blocked;
};
