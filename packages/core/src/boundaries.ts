/**
 * Descripción literal de linderos: recorre el contorno de la finca, averigua con qué
 * colindante linda cada lado y agrupa los tramos seguidos con el mismo vecino.
 * Resultado del tipo «Norte: en línea quebrada de 2 tramos y 23,40 m, entre los vértices
 * 3 y 5, con la parcela 1234567VK1234S0001AB».
 */
import { closeRing, distancePointRing, isCounterClockwise } from './geometry.js';
import type { Point, Polygon } from './types.js';

export interface Lindero {
  rumbo: string;
  /** Vértices inicial y final (numeración del contorno, desde 1). */
  desde: number;
  hasta: number;
  longitud: number;
  tramos: number;
  colindante?: string;
}

const RUMBOS = ['Este', 'Noreste', 'Norte', 'Noroeste', 'Oeste', 'Suroeste', 'Sur', 'Sureste'];

function rumbo(nx: number, ny: number): string {
  const a = Math.atan2(ny, nx); // 0 = Este, π/2 = Norte
  const k = Math.round(a / (Math.PI / 4));
  return RUMBOS[((k % 8) + 8) % 8]!;
}

export function describeBoundaries(finca: Polygon, colindantes: { id: string; polygons: Polygon[] }[], tol = 0.5): Lindero[] {
  // Numeración de vértices igual que en la tabla (el anillo tal como está), recorrido en sentido antihorario
  // para que la normal exterior quede a la derecha.
  const ring = closeRing(finca.exterior).slice(0, -1);
  const n = ring.length;
  const ccw = isCounterClockwise(ring);
  const edges = ring.map((a, i) => {
    const b = ring[(i + 1) % n]!;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    // Normal exterior: a la derecha si el anillo es antihorario, a la izquierda si es horario.
    const nx = ccw ? dy : -dy, ny = ccw ? -dx : dx;
    const samples: Point[] = [0.25, 0.5, 0.75].map((t) => [a[0] + dx * t, a[1] + dy * t]);
    let best: string | undefined, bd = Infinity;
    for (const c of colindantes) {
      const rings = c.polygons.flatMap((p) => [p.exterior, ...p.interiors]);
      const d = Math.max(...samples.map((s) => Math.min(...rings.map((r) => distancePointRing(s, r)))));
      if (d <= tol && d < bd) { bd = d; best = c.id; }
    }
    return { i, len, nx: len ? nx / len : 0, ny: len ? ny / len : 0, col: best };
  });
  // Rumbo de cada lado; los grupos se cortan al cambiar de colindante o de rumbo.
  const key = (e: (typeof edges)[number]) => `${e.col ?? ''}|${rumbo(e.nx, e.ny)}`;
  let start = 0;
  for (let i = 0; i < n; i++) if (key(edges[i]!) !== key(edges[(i + n - 1) % n]!)) { start = i; break; }
  const out: Lindero[] = [];
  let cur: (typeof edges)[number][] = [];
  const flush = () => {
    if (!cur.length) return;
    const L = cur.reduce((s, e) => s + e.len, 0);
    const nx = cur.reduce((s, e) => s + e.nx * e.len, 0), ny = cur.reduce((s, e) => s + e.ny * e.len, 0);
    out.push({ rumbo: rumbo(nx, ny), desde: cur[0]!.i + 1, hasta: ((cur[cur.length - 1]!.i + 1) % n) + 1, longitud: L, tramos: cur.length, colindante: cur[0]!.col });
    cur = [];
  };
  for (let k = 0; k < n; k++) {
    const e = edges[(start + k) % n]!;
    if (cur.length && key(cur[0]!) !== key(e)) flush();
    cur.push(e);
  }
  flush();
  return out;
}

const m = (v: number) => v.toFixed(2).replace('.', ',');

export function linderosText(l: Lindero[], sinColindante = 'vía pública u otra parcela no identificada'): string {
  return l
    .map((x) => `${x.rumbo}: en línea ${x.tramos === 1 ? 'recta' : `quebrada de ${x.tramos} tramos`} de ${m(x.longitud)} m, entre los vértices ${x.desde} y ${x.hasta}, con ${x.colindante ? `la parcela ${x.colindante}` : sinColindante}.`)
    .join('\n');
}
