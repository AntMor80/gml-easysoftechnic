/**
 * Corrección de cartografía desplazada: transformación de Helmert 2D (traslación,
 * o conforme: traslación + giro + escala) por mínimos cuadrados, a partir de pares de
 * puntos homólogos o ajustando automáticamente una geometría sobre otra.
 */
import { closeRing } from './geometry.js';
import type { Point, Polygon } from './types.js';

export type HelmertKind = 'traslacion' | 'rigida' | 'conforme';

/** x' = a·x − b·y + tx ; y' = b·x + a·y + ty (calculado sobre coordenadas centradas). */
export interface Helmert2D {
  kind: HelmertKind;
  a: number;
  b: number;
  tx: number;
  ty: number;
  /** Centro usado para mejorar la precisión numérica. */
  cx: number;
  cy: number;
}

export interface HelmertInfo {
  params: Helmert2D;
  /** Desplazamiento en el centro de la zona (m). */
  dx: number;
  dy: number;
  /** Giro en grados sexagesimales. */
  rotationDeg: number;
  /** Factor de escala en ppm (partes por millón) respecto de 1. */
  scalePpm: number;
  residuals: number[];
  rms: number;
}

export function applyHelmert(t: Helmert2D, [x, y]: Point): Point {
  const u = x - t.cx, v = y - t.cy;
  return [t.a * u - t.b * v + t.tx + t.cx, t.b * u + t.a * v + t.ty + t.cy];
}

export function transformPolygons(polys: Polygon[], t: Helmert2D): Polygon[] {
  return polys.map((p) => ({ exterior: p.exterior.map((q) => applyHelmert(t, q)), interiors: p.interiors.map((r) => r.map((q) => applyHelmert(t, q))) }));
}

/** Ajuste por mínimos cuadrados con pares origen → destino. */
export function helmertFit(pairs: { from: Point; to: Point }[], kind: HelmertKind = 'conforme'): HelmertInfo {
  if (!pairs.length) throw new Error('Hace falta al menos un par de puntos.');
  if (kind !== 'traslacion' && pairs.length < 2) kind = 'traslacion';
  const n = pairs.length;
  const cx = pairs.reduce((s, p) => s + p.from[0], 0) / n;
  const cy = pairs.reduce((s, p) => s + p.from[1], 0) / n;
  const mx = pairs.reduce((s, p) => s + p.to[0], 0) / n - cx;
  const my = pairs.reduce((s, p) => s + p.to[1], 0) / n - cy;
  let a = 1, b = 0;
  if (kind !== 'traslacion') {
    // Coordenadas centradas en sus respectivos centroides.
    let sxx = 0, sab = 0, sba = 0;
    for (const { from, to } of pairs) {
      const u = from[0] - cx, v = from[1] - cy;
      const U = to[0] - cx - mx, V = to[1] - cy - my;
      sxx += u * u + v * v;
      sab += u * U + v * V;
      sba += u * V - v * U;
    }
    if (sxx < 1e-12) { a = 1; b = 0; }
    else {
      a = sab / sxx; b = sba / sxx;
      if (kind === 'rigida') { const k = Math.hypot(a, b); a /= k; b /= k; }
    }
  }
  const params: Helmert2D = { kind, a, b, tx: mx, ty: my, cx, cy };
  const residuals = pairs.map(({ from, to }) => { const q = applyHelmert(params, from); return Math.hypot(q[0] - to[0], q[1] - to[1]); });
  const rms = Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / n);
  return { params, dx: mx, dy: my, rotationDeg: (Math.atan2(b, a) * 180) / Math.PI, scalePpm: (Math.hypot(a, b) - 1) * 1e6, residuals, rms };
}

function nearestOnSegment(p: Point, a: Point, b: Point): Point {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return [a[0] + t * dx, a[1] + t * dy];
}

function nearestOnPolygons(p: Point, polys: Polygon[]): Point {
  let best: Point = p, bd = Infinity;
  for (const poly of polys) for (const r of [poly.exterior, ...poly.interiors]) {
    const ring = closeRing(r);
    for (let i = 0; i < ring.length - 1; i++) {
      const q = nearestOnSegment(p, ring[i]!, ring[i + 1]!);
      const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
      if (d < bd) { bd = d; best = q; }
    }
  }
  return best;
}

/**
 * Ajuste automático (ICP): mueve `source` (p. ej. el Catastro desplazado) sobre `target`
 * (la medición o la cartografía buena). Empareja cada vértice con el punto más cercano del
 * otro contorno, descarta los emparejamientos anómalos y repite hasta que converge.
 */
export function autoAlign(source: Polygon[], target: Polygon[], kind: HelmertKind = 'rigida', maxShift = 30): HelmertInfo {
  const src = source.flatMap((p) => [p.exterior, ...p.interiors].flatMap((r) => closeRing(r).slice(0, -1)));
  if (src.length < 2) throw new Error('No hay geometría suficiente para el ajuste.');
  let total: Helmert2D = { kind, a: 1, b: 0, tx: 0, ty: 0, cx: 0, cy: 0 };
  let cur = src;
  for (let it = 0; it < 50; it++) {
    const pairs = cur.map((p) => ({ from: p, to: nearestOnPolygons(p, target) }));
    const d = pairs.map((q) => Math.hypot(q.to[0] - q.from[0], q.to[1] - q.from[1]));
    const sorted = [...d].sort((x, y) => x - y);
    const med = sorted[Math.floor(sorted.length / 2)]!;
    const lim = Math.min(maxShift, Math.max(3 * med, 0.05));
    const good = pairs.filter((_, i) => d[i]! <= lim);
    if (good.length < 2) break;
    const step = helmertFit(good, kind);
    cur = cur.map((p) => applyHelmert(step.params, p));
    total = compose(step.params, total);
    if (Math.hypot(step.dx, step.dy) < 1e-4 && Math.abs(step.rotationDeg) < 1e-6) break;
  }
  // Informe final con todos los vértices frente a la posición ajustada.
  const pairs = src.map((p) => ({ from: p, to: nearestOnPolygons(applyHelmert(total, p), target) }));
  const residuals = pairs.map(({ from, to }) => { const q = applyHelmert(total, from); return Math.hypot(q[0] - to[0], q[1] - to[1]); });
  const c: Point = [src.reduce((s, p) => s + p[0], 0) / src.length, src.reduce((s, p) => s + p[1], 0) / src.length];
  const moved = applyHelmert(total, c);
  return {
    params: total,
    dx: moved[0] - c[0],
    dy: moved[1] - c[1],
    rotationDeg: (Math.atan2(total.b, total.a) * 180) / Math.PI,
    scalePpm: (Math.hypot(total.a, total.b) - 1) * 1e6,
    residuals,
    rms: Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / residuals.length),
  };
}

/** Composición: primero `inner`, después `outer`. */
function compose(outer: Helmert2D, inner: Helmert2D): Helmert2D {
  // Pasar ambas a forma absoluta x' = a x − b y + e ; y' = b x + a y + f.
  const abs = (t: Helmert2D) => ({ a: t.a, b: t.b, e: t.tx + t.cx - t.a * t.cx + t.b * t.cy, f: t.ty + t.cy - t.b * t.cx - t.a * t.cy });
  const o = abs(outer), i = abs(inner);
  const a = o.a * i.a - o.b * i.b;
  const b = o.b * i.a + o.a * i.b;
  const e = o.a * i.e - o.b * i.f + o.e;
  const f = o.b * i.e + o.a * i.f + o.f;
  return { kind: outer.kind, a, b, tx: e, ty: f, cx: 0, cy: 0 };
}
