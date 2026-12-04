import { describe, expect, it } from 'vitest';
import { aggregate, splitByArea, splitByLine, splitEqual, totalArea } from '../src/index.js';

const rect = (x: number, y: number, w: number, h: number) => ({ exterior: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as [number, number][], interiors: [] });
const L = { exterior: [[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]] as [number, number][], interiors: [] };

describe('operaciones parcelarias', () => {
  it('agrega parcelas contiguas en un recinto sin vértices sobrantes', () => {
    const r = aggregate([[rect(0, 0, 10, 10)], [rect(10, 0, 10, 10)]]);
    expect(r).toHaveLength(1);
    expect(totalArea(r)).toBeCloseTo(200, 6);
    expect(r[0]!.exterior).toHaveLength(4);
  });

  it('divide por una línea dibujada (se prolonga hasta los bordes)', () => {
    const { left, right } = splitByLine([rect(0, 0, 20, 10)], [[8, 4], [8, 6]]);
    expect(totalArea(left)).toBeCloseTo(80, 6);
    expect(totalArea(right)).toBeCloseTo(120, 6);
    expect(() => splitByLine([rect(0, 0, 20, 10)], [[50, 0], [50, 1]])).toThrow('no corta');
  });

  it('divide por una polilínea quebrada', () => {
    const { left, right } = splitByLine([rect(0, 0, 20, 10)], [[10, -1], [10, 5], [5, 11]]);
    expect(totalArea(left) + totalArea(right)).toBeCloseTo(200, 6);
    // a la izquierda (oeste): 10×5 abajo + trapecio de 10 a 5,833 arriba
    expect(totalArea(left)).toBeCloseTo(50 + ((10 + (10 - 25 / 6)) / 2) * 5, 6);
  });

  it('segrega una superficie exacta paralela a un lado, también en una L', () => {
    const r = splitByArea([rect(0, 0, 20, 10)], 50, 0);
    expect(totalArea(r.segregated)).toBeCloseTo(50, 3);
    expect(totalArea(r.rest)).toBeCloseTo(150, 3);
    // contigua al lado 1-2 (y = 0)
    expect(Math.max(...r.segregated[0]!.exterior.map((p) => p[1]))).toBeCloseTo(2.5, 3);
    const l = splitByArea([L], 250, 0);
    expect(totalArea(l.segregated)).toBeCloseTo(250, 3);
    expect(totalArea(l.rest)).toBeCloseTo(250, 3);
  });

  it('divide en partes iguales', () => {
    const parts = splitEqual([rect(0, 0, 30, 10)], 3, 1);
    expect(parts).toHaveLength(3);
    parts.forEach((p) => expect(totalArea(p)).toBeCloseTo(100, 3));
  });
});
