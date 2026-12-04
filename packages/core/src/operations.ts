/**
 * Operaciones parcelarias: segregar (por línea, por superficie o en partes iguales) y agregar.
 * Trabajan en coordenadas proyectadas (UTM), en metros.
 */
import polygonClipping, { type MultiPolygon as PcMulti, type Polygon as PcPoly, type Ring as PcRing } from 'polygon-clipping';
import { bbox, closeRing, distancePointRing, totalArea } from './geometry.js';
import type { Point, Polygon } from './types.js';

const toPcRing = (r: Point[]): PcRing => closeRing(r).map(([x, y]) => [x, y] as [number, number]);
const toPc = (p: Polygon): PcPoly => [toPcRing(p.exterior), ...p.interiors.map(toPcRing)];
const toPcMulti = (ps: Polygon[]): PcMulti => ps.map(toPc);

/** Quita el cierre repetido y los vértices alineados que deja el recorte (colineales a menos de 1 mm). */
function cleanRing(r: PcRing): Point[] {
  let pts = r.map(([x, y]) => [x, y] as Point);
  if (pts.length > 1 && pts[0]![0] === pts[pts.length - 1]![0] && pts[0]![1] === pts[pts.length - 1]![1]) pts = pts.slice(0, -1);
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + pts.length - 1) % pts.length]!, b = pts[i]!, c = pts[(i + 1) % pts.length]!;
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      const dist = len ? Math.abs((c[0] - a[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (c[1] - a[1])) / len : 0;
      const between = (b[0] - a[0]) * (c[0] - a[0]) + (b[1] - a[1]) * (c[1] - a[1]) > 0 && (b[0] - c[0]) * (a[0] - c[0]) + (b[1] - c[1]) * (a[1] - c[1]) > 0;
      if (dist < 0.001 && between) {
        pts.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return pts;
}

const fromPc = (mp: PcMulti): Polygon[] =>
  mp
    .map((poly) => ({ exterior: cleanRing(poly[0]!), interiors: poly.slice(1).map(cleanRing) }))
    .filter((p) => p.exterior.length >= 3 && totalArea([p]) > 1e-6);

/** Une varias parcelas en una (agregación). Las que no se tocan quedan como recintos separados. */
export function aggregate(groups: Polygon[][]): Polygon[] {
  const [first, ...rest] = groups.map(toPcMulti);
  if (!first) return [];
  return fromPc(polygonClipping.union(first, ...rest));
}

/** Semiplano a la izquierda de la recta a→b, como un rectángulo enorme que cubre la zona. */
function halfPlane(a: Point, b: Point, reach: number): PcPoly {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l = Math.hypot(dx, dy) || 1;
  const ux = dx / l, uy = dy / l;
  const nx = -uy, ny = ux; // normal izquierda
  const p1: [number, number] = [a[0] - ux * reach, a[1] - uy * reach];
  const p2: [number, number] = [a[0] + ux * reach, a[1] + uy * reach];
  return [[p1, p2, [p2[0] + nx * reach, p2[1] + ny * reach], [p1[0] + nx * reach, p1[1] + ny * reach], p1]];
}

/**
 * Divide por una polilínea. La línea se prolonga en sus extremos hasta salir de la parcela.
 * Devuelve las partes a la izquierda y a la derecha del sentido en que se dibujó.
 */
export function splitByLine(polys: Polygon[], line: Point[]): { left: Polygon[]; right: Polygon[] } {
  if (line.length < 2) throw new Error('La línea de división necesita al menos dos puntos');
  const [x0, y0, x1, y1] = bbox(polys.flatMap((p) => p.exterior).concat(line));
  const reach = 4 * Math.hypot(x1 - x0, y1 - y0) + 10;
  const ext = (p: Point, q: Point): Point => {
    const l = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
    return [p[0] + ((p[0] - q[0]) / l) * reach, p[1] + ((p[1] - q[1]) / l) * reach];
  };
  const n = line.length;
  const start = ext(line[0]!, line[1]!);
  const end = ext(line[n - 1]!, line[n - 2]!);
  const path = [start, ...line, end];
  // Polígono "lado izquierdo": la línea prolongada y un rodeo lejano por la izquierda.
  const dx = end[0] - start[0], dy = end[1] - start[1];
  const l = Math.hypot(dx, dy) || 1;
  const nx = (-dy / l) * reach * 2, ny = (dx / l) * reach * 2;
  const leftPoly: PcPoly = [[...path.map(([x, y]) => [x, y] as [number, number]), [end[0] + nx, end[1] + ny], [start[0] + nx, start[1] + ny], [start[0], start[1]]]];
  const subject = toPcMulti(polys);
  const left = fromPc(polygonClipping.intersection(subject, [leftPoly]));
  const right = fromPc(polygonClipping.difference(subject, [leftPoly]));
  if (!left.length || !right.length) throw new Error('La línea no corta la parcela');
  return { left, right };
}

/** Lado n (0 = del vértice 1 al 2) del exterior del primer recinto. */
function sideOf(polys: Polygon[], side: number): [Point, Point] {
  const r = closeRing(polys[0]!.exterior);
  const i = ((side % (r.length - 1)) + r.length - 1) % (r.length - 1);
  return [r[i]!, r[i + 1]!];
}

/**
 * Segrega una porción de la superficie pedida con una línea paralela a un lado de la parcela.
 * La porción segregada es la contigua a ese lado.
 */
export function splitByArea(polys: Polygon[], area: number, side = 0): { segregated: Polygon[]; rest: Polygon[]; line: [Point, Point] } {
  const total = totalArea(polys);
  if (!(area > 0) || area >= total) throw new Error(`La superficie a segregar debe estar entre 0 y ${total.toFixed(2)} m²`);
  const [a, b] = sideOf(polys, side);
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l = Math.hypot(dx, dy) || 1;
  const nx = -dy / l, ny = dx / l;
  const ux = dx / l, uy = dy / l;
  const pts = polys.flatMap((p) => p.exterior);
  const proj = pts.map(([x, y]) => (x - a[0]) * nx + (y - a[1]) * ny);
  const dmin = Math.min(...proj), dmax = Math.max(...proj);
  // Distancias medidas hacia el interior desde el lado elegido.
  const inward = Math.abs(dmax) >= Math.abs(dmin) ? 1 : -1;
  const [x0, y0, x1, y1] = bbox(pts);
  const reach = 4 * Math.hypot(x1 - x0, y1 - y0) + 10;
  const subject = toPcMulti(polys);
  const cut = (d: number) => {
    const p: Point = [a[0] + nx * d * inward, a[1] + ny * d * inward];
    const q: Point = [p[0] + ux, p[1] + uy];
    // El semiplano izquierdo de p→q mira hacia +n; si el interior es -n, se invierte.
    const hp = inward === 1 ? halfPlane(q, p, reach) : halfPlane(p, q, reach);
    return { hp, p, q };
  };
  let lo = 0, hi = inward === 1 ? dmax : -dmin, mid = (lo + hi) / 2;
  for (let k = 0; k < 80; k++) {
    mid = (lo + hi) / 2;
    const got = totalArea(fromPc(polygonClipping.intersection(subject, [cut(mid).hp])));
    if (Math.abs(got - area) < 1e-5) break;
    if (got < area) lo = mid; else hi = mid;
  }
  const { hp, p } = cut(mid);
  const segregated = fromPc(polygonClipping.intersection(subject, [hp]));
  const rest = fromPc(polygonClipping.difference(subject, [hp]));
  return { segregated, rest, line: [[p[0] - ux * reach, p[1] - uy * reach], [p[0] + ux * reach, p[1] + uy * reach]] };
}

/** Divide en n partes de igual superficie con líneas paralelas a un lado. */
export function splitEqual(polys: Polygon[], n: number, side = 0): Polygon[][] {
  if (!Number.isInteger(n) || n < 2 || n > 50) throw new Error('El número de partes debe estar entre 2 y 50');
  const part = totalArea(polys) / n;
  const out: Polygon[][] = [];
  let rest = polys;
  for (let i = 0; i < n - 1; i++) {
    // El lado de referencia es el del recinto original: se busca por su orientación en lo que queda.
    const r = splitByArea(rest, part, closestSide(rest, sideOf(polys, side)));
    out.push(r.segregated);
    rest = r.rest;
  }
  out.push(rest);
  return out;
}

/** Índice del lado de `polys` más parecido (dirección y posición) a uno dado. */
function closestSide(polys: Polygon[], ref: [Point, Point]): number {
  const r = closeRing(polys[0]!.exterior);
  const rdx = ref[1][0] - ref[0][0], rdy = ref[1][1] - ref[0][1];
  const rl = Math.hypot(rdx, rdy) || 1;
  let best = 0, bestScore = Infinity;
  for (let i = 0; i < r.length - 1; i++) {
    const dx = r[i + 1]![0] - r[i]![0], dy = r[i + 1]![1] - r[i]![1];
    const l = Math.hypot(dx, dy) || 1;
    const cos = Math.abs((dx * rdx + dy * rdy) / (l * rl));
    const mx = (r[i]![0] + r[i + 1]![0]) / 2, my = (r[i]![1] + r[i + 1]![1]) / 2;
    const dist = Math.abs(((mx - ref[0][0]) * -rdy + (my - ref[0][1]) * rdx) / rl);
    const score = (1 - cos) * 1000 + dist;
    if (score < bestScore) { bestScore = score; best = i; }
  }
  return best;
}

export interface NeighbourEffect {
  refcat: string;
  /** Superficie del colindante según Catastro. */
  catastral: number;
  /** Parte del colindante que pasa a la finca medida (el colindante la pierde). */
  cede: number;
  cedePolys: Polygon[];
  /** Parte de la finca catastral que deja de serlo y queda junto a este colindante (estimación). */
  recibe: number;
  recibePolys: Polygon[];
  /** Superficie resultante estimada del colindante. */
  resultante: number;
  afectado: boolean;
}

export interface AffectionResult {
  catastral: number;
  medida: number;
  /** Superficie ganada respecto de la parcela catastral. */
  ganada: number;
  /** Superficie perdida respecto de la parcela catastral. */
  perdida: number;
  colindantes: NeighbourEffect[];
  /** Superficie ganada que no pertenece a ningún colindante cargado (vía pública, parcelas no consultadas…). */
  ganadaSinAsignar: number;
  ganadaSinAsignarPolys: Polygon[];
  /** Superficie perdida que no linda con ningún colindante cargado. */
  perdidaSinAsignar: number;
  perdidaSinAsignarPolys: Polygon[];
}

/** Longitud del contorno de `piece` que queda a menos de `gap` m de `target` (muestreo cada ~0,1 m). */
function contactLength(piece: Polygon, target: Polygon[], gap: number): number {
  const rings = target.flatMap((t) => [t.exterior, ...t.interiors]);
  const ring = closeRing(piece.exterior);
  let len = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i]!, b = ring[i + 1]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(l / 0.1));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const q: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (rings.some((r) => distancePointRing(q, r) <= gap)) len += l / n;
    }
  }
  return len;
}

/**
 * Afección a colindantes (art. 199 LH, Ley 13/2015): compara la finca medida con la parcela catastral
 * y calcula, para cada colindante, la superficie que cede a la finca y la que recibe de ella.
 * La superficie perdida por la finca se atribuye al colindante con más lindero en contacto (a menos de `maxGap` m).
 * Diferencias menores que `tol` m² se consideran ruido de dibujo.
 */
export function neighbourEffects(
  medida: Polygon[],
  catastral: Polygon[],
  colindantes: { refcat: string; polygons: Polygon[] }[],
  tol = 0.01,
  maxGap = 1,
): AffectionResult {
  const M = toPcMulti(medida);
  const C = toPcMulti(catastral);
  const gained = fromPc(polygonClipping.difference(M, C));
  const lost = fromPc(polygonClipping.difference(C, M));
  const effects: NeighbourEffect[] = colindantes.map((n) => {
    const cedePolys = fromPc(polygonClipping.intersection(M, toPcMulti(n.polygons))).filter((p) => totalArea([p]) >= tol / 10);
    return { refcat: n.refcat, catastral: totalArea(n.polygons), cede: totalArea(cedePolys), cedePolys, recibe: 0, recibePolys: [], resultante: 0, afectado: false };
  });
  const lostFree: Polygon[] = [];
  for (const piece of lost) {
    if (totalArea([piece]) < tol / 10) continue;
    // Se atribuye al colindante con más contorno en contacto con el trozo perdido.
    let best = -1, bestL = 0;
    colindantes.forEach((n, i) => {
      const l = contactLength(piece, n.polygons, maxGap);
      if (l > bestL) { bestL = l; best = i; }
    });
    if (best >= 0) effects[best]!.recibePolys.push(piece);
    else lostFree.push(piece);
  }
  for (const e of effects) {
    e.recibe = totalArea(e.recibePolys);
    e.resultante = e.catastral - e.cede + e.recibe;
    e.afectado = e.cede >= tol || e.recibe >= tol;
  }
  const cededTotal = effects.flatMap((e) => e.cedePolys);
  const gainedFree = cededTotal.length ? fromPc(polygonClipping.difference(toPcMulti(gained), toPcMulti(cededTotal))) : gained;
  return {
    catastral: totalArea(catastral),
    medida: totalArea(medida),
    ganada: totalArea(gained),
    perdida: totalArea(lost),
    colindantes: effects,
    ganadaSinAsignar: totalArea(gainedFree),
    ganadaSinAsignarPolys: gainedFree,
    perdidaSinAsignar: totalArea(lostFree),
    perdidaSinAsignarPolys: lostFree,
  };
}
