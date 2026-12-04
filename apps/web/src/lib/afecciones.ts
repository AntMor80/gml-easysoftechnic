import { bbox, infoHasFeatures, pointInPolygon, wmsInfoUrl, type AfeccionLayer, type Point, type Polygon } from '@gml/core';
import { wmsFetch } from './mapImages';

export const CUSTOM_KEY = 'gml-easysoftechnic:wms-propios';

export function loadCustomWms(): AfeccionLayer[] {
  try { return JSON.parse(localStorage.getItem(CUSTOM_KEY) ?? '[]') as AfeccionLayer[]; } catch { return []; }
}
export function saveCustomWms(l: AfeccionLayer[]) {
  try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(l)); } catch { /* sin almacenamiento */ }
}

export type AfeccionResult = { layer: AfeccionLayer; status: 'afecta' | 'no' | 'error'; detail?: string };

/** Puntos de muestra: vértices y una rejilla de puntos interiores de la parcela. */
function samplePoints(polys: Polygon[]): Point[] {
  const pts: Point[] = polys.flatMap((p) => p.exterior);
  const [x0, y0, x1, y1] = bbox(pts);
  const n = 5;
  for (let i = 1; i < n; i++) for (let j = 1; j < n; j++) {
    const q: Point = [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * j) / n];
    if (polys.some((p) => pointInPolygon(q, p))) pts.push(q);
  }
  // Como máximo 24 consultas por capa.
  const step = Math.ceil(pts.length / 24);
  return pts.filter((_, i) => i % step === 0);
}

/**
 * Comprueba con GetFeatureInfo si cada capa tiene algún elemento en la parcela. Es una
 * comprobación orientativa: el informe oficial lo emite el organismo competente.
 */
export async function checkAfecciones(polys: Polygon[], epsg: number, layers: AfeccionLayer[], onProgress?: (done: number) => void): Promise<AfeccionResult[]> {
  const pts = samplePoints(polys);
  const [x0, y0, x1, y1] = bbox(polys.flatMap((p) => p.exterior));
  const pad = Math.max(x1 - x0, y1 - y0) * 0.1 + 2;
  const side = Math.max(x1 - x0, y1 - y0) + 2 * pad;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const box: [number, number, number, number] = [cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2];
  const size = 256;
  const out: AfeccionResult[] = [];
  let done = 0;
  for (const layer of layers) {
    let hit = false, errors = 0, answered = 0;
    let format = 'application/json';
    for (const [x, y] of pts) {
      const px = ((x - box[0]) / side) * size, py = ((box[3] - y) / side) * size;
      try {
        let text = await wmsFetch(wmsInfoUrl(layer, box, epsg, size, px, py, format), false);
        let r = infoHasFeatures(text);
        if (r === undefined && format === 'application/json') {
          // Servicios que no dan JSON (p. ej. los del IGN): se repite en HTML.
          format = 'text/html';
          text = await wmsFetch(wmsInfoUrl(layer, box, epsg, size, px, py, format), false);
          r = infoHasFeatures(text);
        }
        if (r === undefined) errors++;
        else { answered++; if (r) { hit = true; break; } }
      } catch {
        errors++;
        if (errors >= 3 && !answered) break;
      }
    }
    out.push(hit ? { layer, status: 'afecta' } : answered ? { layer, status: 'no' } : { layer, status: 'error', detail: 'El servicio no ha respondido o no permite consultas desde aquí.' });
    onProgress?.(++done);
  }
  return out;
}
