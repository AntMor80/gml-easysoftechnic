import { describe, expect, it } from 'vitest';
import { applyHelmert, autoAlign, helmertFit, transformPolygons } from '../src/index.js';
import type { Polygon } from '../src/index.js';

const L: Polygon = { exterior: [[500000, 4400000], [500030, 4400000], [500030, 4400010], [500012, 4400010], [500012, 4400025], [500000, 4400025]], interiors: [] };
const truth = { kind: 'rigida' as const, a: Math.cos(0.004), b: Math.sin(0.004), tx: 1.8, ty: -2.4, cx: 500010, cy: 4400010 };

describe('Helmert 2D', () => {
  it('recupera la transformación a partir de pares', () => {
    const pairs = L.exterior.map((p) => ({ from: p, to: applyHelmert(truth, p) }));
    const r = helmertFit(pairs, 'conforme');
    expect(r.rms).toBeLessThan(1e-6);
    expect(r.rotationDeg).toBeCloseTo((0.004 * 180) / Math.PI, 6);
    expect(Math.abs(r.scalePpm)).toBeLessThan(0.01);
  });
  it('traslación con un solo par', () => {
    const r = helmertFit([{ from: [0, 0], to: [1, 2] }], 'conforme');
    expect(r.params.kind).toBe('traslacion');
    expect(applyHelmert(r.params, [5, 5])).toEqual([6, 7]);
  });
  it('ajusta automáticamente una parcela desplazada sobre la medida', () => {
    const shifted = transformPolygons([L], truth);
    const r = autoAlign(shifted, [L], 'rigida');
    expect(r.rms).toBeLessThan(0.001);
    const back = transformPolygons(shifted, r.params)[0]!;
    back.exterior.forEach((p, i) => { expect(p[0]).toBeCloseTo(L.exterior[i]![0], 3); expect(p[1]).toBeCloseTo(L.exterior[i]![1], 3); });
  });
});

import { infoHasFeatures, wmsInfoUrl, AFECCIONES, isAllowedAfeccionUrl } from '../src/index.js';
describe('afecciones', () => {
  it('interpreta respuestas de GetFeatureInfo', () => {
    expect(infoHasFeatures('{"type":"FeatureCollection","features":[]}')).toBe(false);
    expect(infoHasFeatures('{"type":"FeatureCollection","features":[{"id":1}]}')).toBe(true);
    expect(infoHasFeatures('<ServiceExceptionReport>x</ServiceExceptionReport>')).toBeUndefined();
    expect(infoHasFeatures('<html><body><table><tr><th>a</th></tr></table></body></html>')).toBe(false);
  });
  it('construye consultas solo a servidores permitidos', () => {
    const u = wmsInfoUrl(AFECCIONES[0]!, [0, 0, 10, 10], 25830, 101, 50, 50);
    expect(u).toContain('QUERY_LAYERS=DPH_Estimado');
    expect(AFECCIONES.every((l) => isAllowedAfeccionUrl(l.url))).toBe(true);
    expect(isAllowedAfeccionUrl('https://evil.example/wms')).toBe(false);
  });
});

import { parseElevation } from '../src/index.js';
describe('cotas', () => {
  it('lee la cota de varias respuestas', () => {
    expect(parseElevation('GetFeatureInfo results:\n\nLayer \'EL.GridCoverage\'\n  value_0 = \'650.25\'')).toBe(650.25);
    expect(parseElevation('{"features":[{"properties":{"GRAY_INDEX":712.4}}]}')).toBe(712.4);
    expect(parseElevation('<table><tr><td>Altitud</td><td>845,3</td></tr></table>')).toBe(845.3);
    expect(parseElevation('nada')).toBeUndefined();
  });
});
