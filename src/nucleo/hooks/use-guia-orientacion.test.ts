import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGuiaOrientacion } from "./use-guia-orientacion";

type ChangeListener = (event: MediaQueryListEvent) => void;

describe("useGuiaOrientacion", () => {
  const originalMatchMedia = window.matchMedia;
  const listeners = new Set<ChangeListener>();
  let matches = false;

  const mediaQuery = {
    get matches() {
      return matches;
    },
    media: "(orientation: landscape) and (pointer: coarse)",
    onchange: null,
    addEventListener: vi.fn((_type: string, listener: ChangeListener) => {
      listeners.add(listener);
    }),
    removeEventListener: vi.fn((_type: string, listener: ChangeListener) => {
      listeners.delete(listener);
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  } as unknown as MediaQueryList;

  const emitChange = (value: boolean) => {
    matches = value;
    listeners.forEach((listener) =>
      listener({ matches: value } as MediaQueryListEvent)
    );
  };

  beforeEach(() => {
    matches = false;
    listeners.clear();
    window.matchMedia = vi.fn(() => mediaQuery);
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("se activa en un dispositivo táctil en horizontal y se desactiva al volver a vertical", () => {
    const { result } = renderHook(() => useGuiaOrientacion());

    expect(result.current).toBe(false);

    act(() => emitChange(true));
    expect(result.current).toBe(true);

    act(() => emitChange(false));
    expect(result.current).toBe(false);
  });
});
