import { describe, expect, it } from "vitest";
import { computeSampleDelay, computeSampleSize } from "./document-frame";

describe("computeSampleSize", () => {
  it("reduce un video horizontal conservando la relación de aspecto", () => {
    expect(computeSampleSize(1280, 720, 640)).toEqual({
      width: 640,
      height: 360,
    });
  });

  it("reduce un video vertical por su lado mayor", () => {
    expect(computeSampleSize(720, 1280, 640)).toEqual({
      width: 360,
      height: 640,
    });
  });

  it("no amplía imágenes más pequeñas que el modelo", () => {
    expect(computeSampleSize(320, 240, 640)).toEqual({
      width: 320,
      height: 240,
    });
  });

  it("devuelve null con dimensiones inválidas", () => {
    expect(computeSampleSize(0, 720, 640)).toBeNull();
    expect(computeSampleSize(1280, 0, 640)).toBeNull();
    expect(computeSampleSize(1280, 720, 0)).toBeNull();
  });
});

describe("computeSampleDelay", () => {
  it("aplica un factor de 2 al ciclo medido", () => {
    expect(computeSampleDelay(300, 900, 1600)).toBe(900);
    expect(computeSampleDelay(600, 900, 1600)).toBe(1200);
  });

  it("respeta el mínimo y el máximo", () => {
    expect(computeSampleDelay(50, 900, 1600)).toBe(900);
    expect(computeSampleDelay(5000, 900, 1600)).toBe(1600);
  });

  it("usa el mínimo cuando el ciclo no es válido", () => {
    expect(computeSampleDelay(Number.NaN, 900, 1600)).toBe(900);
    expect(computeSampleDelay(0, 900, 1600)).toBe(900);
  });

  it("tolera rangos invertidos", () => {
    expect(computeSampleDelay(300, 1600, 900)).toBe(1600);
  });
});
