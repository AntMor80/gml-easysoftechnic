/**
 * Plano a escala en PDF (A4 o A3), con ortofoto y/o Catastro de fondo, cuadrícula UTM,
 * norte, escala gráfica y cajetín con logo y datos del técnico.
 */
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import { CRS_DEFS } from '../crs.js';
import { bbox, closeRing, signedArea } from '../geometry.js';
import type { Point } from '../types.js';
import { fechaLarga } from './coordinateReport.js';
import type { Person } from './data.js';
import type { PlanLayer } from './svg.js';

export type Paper = 'A4' | 'A3';
export type Orientation = 'landscape' | 'portrait';

export const STANDARD_SCALES = [50, 100, 200, 250, 500, 750, 1000, 1500, 2000, 2500, 5000, 10000, 25000];

const MM = 72 / 25.4;
const PAPER_MM: Record<Paper, [number, number]> = { A4: [297, 210], A3: [420, 297] };
const MARGIN = 10; // mm
const BLOCK = 34; // alto del cajetín, mm

export interface SheetLayout {
  paper: Paper;
  orientation: Orientation;
  scale: number;
  /** Tamaño de página en puntos. */
  pageW: number;
  pageH: number;
  /** Marco del mapa en puntos (desde la esquina superior izquierda). */
  frame: { x: number; y: number; w: number; h: number };
  /** Extensión del marco en coordenadas del terreno: [minx, miny, maxx, maxy]. */
  extent: [number, number, number, number];
}

/** Calcula el marco y la escala. Sin escala, elige la normalizada más grande en la que cabe todo. */
export function sheetLayout(points: Point[], paper: Paper, orientation: Orientation, scale?: number): SheetLayout {
  if (!points.length) throw new Error('No hay nada que dibujar.');
  const [a, b] = PAPER_MM[paper];
  const [wmm, hmm] = orientation === 'landscape' ? [a, b] : [b, a];
  const fw = wmm - 2 * MARGIN, fh = hmm - 2 * MARGIN - BLOCK;
  const [minx, miny, maxx, maxy] = bbox(points);
  const dx = Math.max(maxx - minx, 1) * 1.15, dy = Math.max(maxy - miny, 1) * 1.15;
  const s = scale ?? STANDARD_SCALES.find((k) => (dx * 1000) / k <= fw && (dy * 1000) / k <= fh) ?? Math.ceil(Math.max((dx * 1000) / fw, (dy * 1000) / fh) / 1000) * 1000;
  const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2;
  const ew = (fw / 1000) * s, eh = (fh / 1000) * s;
  return {
    paper, orientation, scale: s,
    pageW: wmm * MM, pageH: hmm * MM,
    frame: { x: MARGIN * MM, y: MARGIN * MM, w: fw * MM, h: fh * MM },
    extent: [cx - ew / 2, cy - eh / 2, cx + ew / 2, cy + eh / 2],
  };
}

/** Tamaño en píxeles para pedir el fondo (unos 150 ppp, como máximo 2400 px de lado). */
export function backgroundPixels(l: SheetLayout, dpi = 150): [number, number] {
  let w = (l.frame.w / 72) * dpi, h = (l.frame.h / 72) * dpi;
  const k = Math.min(1, 2400 / Math.max(w, h));
  w *= k; h *= k;
  return [Math.round(w), Math.round(h)];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function niceStep(target: number): number {
  const mag = 10 ** Math.floor(Math.log10(target));
  return [1, 2, 5, 10].map((k) => k * mag).find((v) => v >= target) ?? 10 * mag;
}

/** Dibujo vectorial del marco: capas, cuadrícula UTM, norte y escala gráfica. */
export function sheetSvg(layers: PlanLayer[], l: SheetLayout, halo = true): string {
  const { w, h } = l.frame;
  const [minx, miny, maxx, maxy] = l.extent;
  const k = w / (maxx - minx);
  const X = (x: number) => ((x - minx) * k).toFixed(2);
  const Y = (y: number) => (h - (y - miny) * k).toFixed(2);
  const parts: string[] = [];
  const text = (x: string | number, y: string | number, t: string, size: number, fill: string, extra = '') =>
    (halo ? `<text x="${x}" y="${y}" font-size="${size}" font-family="Helvetica" fill="#fff" stroke="#fff" stroke-width="2.4" ${extra}>${esc(t)}</text>` : '') +
    `<text x="${x}" y="${y}" font-size="${size}" font-family="Helvetica" fill="${fill}" ${extra}>${esc(t)}</text>`;
  for (const ly of layers) {
    for (const p of ly.polygons) {
      const d = [p.exterior, ...p.interiors].map((r) => 'M' + closeRing(r).map(([x, y]) => `${X(x)} ${Y(y)}`).join('L') + 'Z').join(' ');
      parts.push(`<path d="${d}" fill="${ly.fill ?? 'none'}" fill-rule="evenodd" stroke="${ly.stroke}" stroke-width="${ly.numberVertices ? 1.4 : 1}"/>`);
    }
  }
  for (const ly of layers) {
    if (!ly.numberVertices) continue;
    for (const p of ly.polygons) {
      closeRing(p.exterior).slice(0, -1).forEach(([x, y], i) => {
        parts.push(`<circle cx="${X(x)}" cy="${Y(y)}" r="1.8" fill="${ly.stroke}"/>`);
        parts.push(text(Number(X(x)) + 3, Number(Y(y)) - 3, String(i + 1), 7, ly.stroke));
      });
    }
  }
  for (const ly of layers) {
    if (!ly.label || !ly.polygons.length) continue;
    const big = ly.polygons.reduce((a, b) => (Math.abs(signedArea(b.exterior)) > Math.abs(signedArea(a.exterior)) ? b : a));
    const [x0, y0, x1, y1] = bbox(big.exterior);
    parts.push(text(X((x0 + x1) / 2), Number(Y((y0 + y1) / 2)) + 3, ly.label, 8, ly.stroke, 'font-weight="bold" text-anchor="middle"'));
  }
  // Cuadrícula UTM: marcas en el borde cada «paso» metros, con su coordenada.
  const step = niceStep((maxx - minx) / 6);
  for (let x = Math.ceil(minx / step) * step; x < maxx; x += step) {
    parts.push(`<line x1="${X(x)}" y1="0" x2="${X(x)}" y2="6" stroke="#000" stroke-width="0.6"/><line x1="${X(x)}" y1="${h - 6}" x2="${X(x)}" y2="${h}" stroke="#000" stroke-width="0.6"/>`);
    parts.push(text(Number(X(x)) + 2, 13, x.toFixed(0), 6, '#000'));
  }
  for (let y = Math.ceil(miny / step) * step; y < maxy; y += step) {
    parts.push(`<line x1="0" y1="${Y(y)}" x2="6" y2="${Y(y)}" stroke="#000" stroke-width="0.6"/><line x1="${w - 6}" y1="${Y(y)}" x2="${w}" y2="${Y(y)}" stroke="#000" stroke-width="0.6"/>`);
    parts.push(text(8, Number(Y(y)) - 2, y.toFixed(0), 6, '#000'));
  }
  // Escala gráfica (unos 4 cm) y norte.
  const len = niceStep(((40 / 1000) * l.scale) / 1.6);
  const px = len * k, sx = 14, sy = h - 16;
  parts.push(`<rect x="${sx - 4}" y="${sy - 14}" width="${px + 30}" height="22" fill="#fff" fill-opacity="0.85"/>`);
  parts.push(`<rect x="${sx}" y="${sy}" width="${(px / 2).toFixed(2)}" height="3" fill="#000"/><rect x="${(sx + px / 2).toFixed(2)}" y="${sy}" width="${(px / 2).toFixed(2)}" height="3" fill="#fff" stroke="#000" stroke-width="0.5"/>`);
  parts.push(`<text x="${sx}" y="${sy - 3}" font-size="7" font-family="Helvetica">0</text><text x="${(sx + px).toFixed(2)}" y="${sy - 3}" font-size="7" font-family="Helvetica" text-anchor="middle">${len} m</text>`);
  parts.push(`<circle cx="${w - 22}" cy="30" r="15" fill="#fff" fill-opacity="0.85"/><path d="M${w - 22} 16 L${w - 16} 36 L${w - 22} 31 L${w - 28} 36 Z" fill="#000"/><text x="${w - 22}" y="44" font-size="8" font-weight="bold" text-anchor="middle" font-family="Helvetica">N</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w.toFixed(2)}" height="${h.toFixed(2)}" viewBox="0 0 ${w.toFixed(2)} ${h.toFixed(2)}">${parts.join('')}<rect x="0" y="0" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="none" stroke="#000" stroke-width="1"/></svg>`;
}

export interface PlanSheetData {
  layout: SheetLayout;
  layers: PlanLayer[];
  /** Imágenes de fondo (data URL) que cubren exactamente el marco, de abajo arriba. */
  backgrounds?: string[];
  titulo: string;
  numero?: string;
  referencia?: string;
  situacion?: string;
  cliente?: string;
  autor: Person;
  logo?: string;
  epsg: number;
  fecha?: string;
  leyenda?: { color: string; texto: string }[];
  fuentes?: string;
}

export function planSheetDefinition(d: PlanSheetData): TDocumentDefinitions {
  const l = d.layout;
  const { x, y, w, h } = l.frame;
  const by = y + h + 4;
  const bh = BLOCK * MM - 4;
  const col = (title: string, lines: (string | undefined)[], width: number, opts: { bold?: boolean } = {}) => ({
    width,
    stack: [
      { text: title, fontSize: 6, color: '#666' },
      ...lines.filter(Boolean).map((t, i) => ({ text: t!, fontSize: i === 0 && opts.bold ? 10 : 7.5, bold: i === 0 && !!opts.bold })),
    ],
  });
  const leyenda = (d.leyenda ?? []).map((g) => ({ columns: [{ canvas: [{ type: 'rect' as const, x: 0, y: 1.5, w: 9, h: 5, color: g.color }], width: 12 }, { text: g.texto, fontSize: 6.5 }], columnGap: 0 }));
  const usable = w - (d.logo ? 70 : 0);
  const block: Content = {
    columns: [
      ...(d.logo ? [{ image: d.logo, fit: [62, bh - 6] as [number, number], width: 70 }] : []),
      col('PLANO', [d.titulo, d.situacion, d.referencia ? `Ref.: ${d.referencia}` : undefined], usable * 0.34, { bold: true }),
      col('TÉCNICO', [d.autor.nombre, d.autor.titulacion, [d.autor.colegio, d.autor.numeroColegiado ? `n.º ${d.autor.numeroColegiado}` : ''].filter(Boolean).join(' · ') || undefined, d.cliente ? `Cliente: ${d.cliente}` : undefined], usable * 0.24),
      { width: usable * 0.2, stack: [{ text: 'LEYENDA', fontSize: 6, color: '#666' }, ...leyenda] },
      {
        width: '*',
        stack: [
          { text: 'ESCALA', fontSize: 6, color: '#666' },
          { text: `1:${l.scale.toLocaleString('es-ES')}`, fontSize: 12, bold: true },
          { text: `${l.paper} · ${fechaLarga(d.fecha)}`, fontSize: 7 },
          { text: `EPSG:${d.epsg} ${CRS_DEFS[d.epsg]?.name ?? ''}`, fontSize: 6.5 },
          ...(d.numero ? [{ text: `Plano n.º ${d.numero}`, fontSize: 7.5, bold: true }] : []),
        ],
      },
    ],
    columnGap: 8,
  } as Content;
  return {
    pageSize: l.paper,
    pageOrientation: l.orientation,
    pageMargins: [0, 0, 0, 0],
    info: { title: d.titulo, author: d.autor.nombre },
    content: [
      ...(d.backgrounds ?? []).map((img) => ({ image: img, width: w, height: h, absolutePosition: { x, y } }) as Content),
      { svg: sheetSvg(d.layers, l, !!d.backgrounds?.length), width: w, height: h, absolutePosition: { x, y } } as Content,
      { canvas: [{ type: 'rect', x: 0, y: 0, w, h: bh, lineWidth: 0.8, lineColor: '#000' }], absolutePosition: { x, y: by - 2 } } as Content,
      { ...(block as object), absolutePosition: { x: x + 6, y: by + 2 } } as Content,
      { text: `${d.fuentes ? d.fuentes + ' · ' : ''}Imprimir a tamaño real (100 %, sin «ajustar a página») para conservar la escala.`, fontSize: 5.5, color: '#555', absolutePosition: { x, y: l.pageH - 8 * MM + 9 } } as Content,
    ],
    defaultStyle: { font: 'Roboto' },
  };
}

/**
 * Marco suelto (sin página) de w × h puntos que encuadra los puntos con un margen:
 * sirve para componer imágenes de mapa (fondo + dibujo) que van dentro de un informe.
 */
export function frameLayout(points: Point[], w: number, h: number, margin = 0.35, minSize = 40): SheetLayout {
  const [minx, miny, maxx, maxy] = bbox(points);
  const dx = Math.max(maxx - minx, minSize) * (1 + 2 * margin), dy = Math.max(maxy - miny, minSize) * (1 + 2 * margin);
  const k = Math.max(dx / w, dy / h); // metros por punto
  const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2;
  const ew = w * k, eh = h * k;
  return {
    paper: 'A4', orientation: 'portrait',
    scale: Math.round(k / (0.0254 / 72)),
    pageW: w, pageH: h,
    frame: { x: 0, y: 0, w, h },
    extent: [cx - ew / 2, cy - eh / 2, cx + ew / 2, cy + eh / 2],
  };
}
