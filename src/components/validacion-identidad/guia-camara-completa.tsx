import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

interface Props {
  videoRef: RefObject<HTMLVideoElement>;
  /** Marco y demás elementos que deben moverse con la imagen de la cámara. */
  overlay?: ReactNode;
  /** Mensajes y tarjetas de estado, siempre anclados arriba. */
  top?: ReactNode;
  /** Controles opcionales del modo de diagnóstico local. */
  bottom?: ReactNode;
  label?: string;
}

/**
 * Capa de pantalla completa de la guía. El escenario conserva la proporción
 * del video para que los recuadros normalizados sigan alineados con la imagen.
 * Los mensajes viven fuera del escenario para quedar siempre en la parte
 * superior y no desplazar la cámara.
 */
export const GuiaCamaraCompleta: React.FC<Props> = ({
  videoRef,
  overlay,
  top,
  bottom,
  label = "Guía para capturar el documento",
}) => {
  const shellRef = useRef<HTMLElement>(null);
  const [videoSize, setVideoSize] = useState({ width: 0, height: 0 });
  const [bounds, setBounds] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 0,
    height: typeof window !== "undefined" ? window.innerHeight : 0,
  }));

  useEffect(() => {
    const measure = () => {
      const shell = shellRef.current;
      const width = shell?.clientWidth || window.innerWidth;
      const height = shell?.clientHeight || window.innerHeight;
      setBounds((previous) =>
        previous.width === width && previous.height === height
          ? previous
          : { width, height }
      );
    };

    measure();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && shellRef.current) {
      observer = new ResizeObserver(measure);
      observer.observe(shellRef.current);
    }

    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    window.visualViewport?.addEventListener("resize", measure);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
      window.visualViewport?.removeEventListener("resize", measure);
    };
  }, []);

  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const previous = {
      htmlOverflow: html.style.overflow,
      bodyOverflow: body.style.overflow,
      htmlOverscroll: html.style.overscrollBehavior,
      bodyOverscroll: body.style.overscrollBehavior,
    };

    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.overscrollBehavior = "none";

    return () => {
      html.style.overflow = previous.htmlOverflow;
      body.style.overflow = previous.bodyOverflow;
      html.style.overscrollBehavior = previous.htmlOverscroll;
      body.style.overscrollBehavior = previous.bodyOverscroll;
    };
  }, []);

  const aspect =
    videoSize.width > 0 && videoSize.height > 0
      ? videoSize.width / videoSize.height
      : 0;

  let stageStyle: CSSProperties | undefined;
  if (aspect > 0 && bounds.width > 0 && bounds.height > 0) {
    const width = Math.min(bounds.width, bounds.height * aspect);
    const height = width / aspect;
    stageStyle = { width, height };
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <section ref={shellRef} className="document-guide-shell" aria-label={label}>
      <div className="document-guide-stage" style={stageStyle}>
        <video
          ref={videoRef}
          className="document-guide-video"
          muted
          playsInline
          autoPlay
          onLoadedMetadata={(event) => {
            const video = event.currentTarget;
            if (video.videoWidth > 0 && video.videoHeight > 0) {
              setVideoSize({
                width: video.videoWidth,
                height: video.videoHeight,
              });
            }
          }}
        />
        {overlay ? <div className="document-guide-overlay">{overlay}</div> : null}
      </div>

      <div className="document-guide-top">{top}</div>
      {bottom ? <div className="document-guide-bottom">{bottom}</div> : null}
    </section>,
    document.body
  );
};
