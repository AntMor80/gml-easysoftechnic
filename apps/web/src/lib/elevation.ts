import { MDT_LAYER, parseElevation, wmsInfoUrl, type Point } from '@gml/core';
import { wmsFetch } from './mapImages';

let format: string | undefined;

/** Cota del terreno (MDT del IGN) en un punto, o undefined si el servicio no la da. */
export async function elevationAt([x, y]: Point, epsg: number): Promise<number | undefined> {
  const box: [number, number, number, number] = [x - 2.5, y - 2.5, x + 2.5, y + 2.5];
  for (const f of format ? [format] : ['text/plain', 'application/json', 'text/html']) {
    try {
      const z = parseElevation(await wmsFetch(wmsInfoUrl(MDT_LAYER, box, epsg, 5, 2, 2, f), false));
      if (z !== undefined) { format = f; return z; }
    } catch { /* se prueba el siguiente formato */ }
  }
  return undefined;
}

/** Cotas de varios puntos, de cuatro en cuatro. */
export async function elevations(points: Point[], epsg: number, onProgress?: (n: number) => void): Promise<(number | undefined)[]> {
  const out: (number | undefined)[] = new Array(points.length);
  let next = 0, done = 0;
  const worker = async () => {
    while (next < points.length) {
      const i = next++;
      out[i] = await elevationAt(points[i]!, epsg);
      onProgress?.(++done);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return out;
}
