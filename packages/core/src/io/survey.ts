/**
 * Levantamientos de estación total y GNSS: ficheros de puntos con código.
 * - Texto (CSV/TXT): número de punto, X, Y, [Z], [código], con coma, punto y coma, tabulador
 *   o espacios, decimales con punto o coma y cabecera opcional. El orden (PENZD, PNEZD…)
 *   se detecta por el tamaño de las coordenadas (en España la Y UTM es de 7 cifras).
 * - Leica GSI-8 y GSI-16: palabras 11 (punto), 81 (E), 82 (N), 83 (cota) y 71 (código).
 * Los puntos con el mismo código, en el orden del fichero, forman cada recinto.
 */
import type { Point, Polygon } from '../types.js';

export interface SurveyPoint {
  id: string;
  x: number;
  y: number;
  z?: number;
  code: string;
}

export type SurveyOrder = 'auto' | 'PENZD' | 'PNEZD';

const num = (s: string) => Number(s.replace(',', '.'));

function parseGsi(text: string): SurveyPoint[] {
  const out: SurveyPoint[] = [];
  for (const line of text.split(/\r?\n/)) {
    const words = line.trim().replace(/^\*/, '').split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const p: Partial<SurveyPoint> = { code: '' };
    for (const w of words) {
      const key = w.slice(0, 2);
      const sign = w[6] === '-' ? -1 : 1;
      const data = w.slice(7);
      const unit = w[5];
      // Unidades: 0 = mm (por defecto), 1 = 1/1000 pie, 6 = 1/10 mm, 7 = 1/100 mm, 8 = 1/10000 m (0,1 mm).
      const div = unit === '6' ? 10000 : unit === '7' ? 100000 : unit === '8' ? 100000 : 1000;
      if (key === '11') p.id = data.replace(/^0+/, '') || '0';
      else if (key === '81') p.x = (sign * Number(data)) / div;
      else if (key === '82') p.y = (sign * Number(data)) / div;
      else if (key === '83') p.z = (sign * Number(data)) / div;
      else if (key === '71') p.code = data.replace(/^0+(?=\D)/, '').trim();
    }
    if (p.id !== undefined && Number.isFinite(p.x) && Number.isFinite(p.y)) out.push(p as SurveyPoint);
  }
  return out;
}

/** Lee el fichero de puntos. */
export function parseSurvey(text: string, order: SurveyOrder = 'auto'): SurveyPoint[] {
  if (/^\*?11[0-9.]{4}[+-]/m.test(text)) return parseGsi(text);
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^[#;/]/.test(l));
  const splitLine = (l: string): string[] => {
    if (l.includes(';')) return l.split(';').map((s) => s.trim());
    if (l.includes('\t')) return l.split('\t').map((s) => s.trim());
    // Coma como separador solo si no es la coma decimal (hay más de 3 campos o espacios).
    if ((l.match(/,/g) ?? []).length >= 2 && !/\d,\d+\s/.test(l)) return l.split(',').map((s) => s.trim());
    return l.split(/\s+/);
  };
  const isNum = (s: string | undefined) => s !== undefined && /^-?\d+(?:[.,]\d+)?$/.test(s);
  const rows = lines.map(splitLine).filter((r) => r.filter(isNum).length >= 2);
  const out: SurveyPoint[] = [];
  rows.forEach((r, i) => {
    // Columnas numéricas candidatas a coordenadas (las de valor grande).
    const numsIdx = r.map((s, k) => (isNum(s) ? k : -1)).filter((k) => k >= 0);
    let id: string, a: number, b: number, z: number | undefined, rest: string[];
    const first = r[0]!;
    // Si la primera columna es un número pequeño o texto, es el número de punto.
    const firstIsId = !isNum(first) || (numsIdx.length >= 3 && Math.abs(num(first)) < 100000);
    const start = firstIsId ? 1 : 0;
    id = firstIsId ? first : String(i + 1);
    a = num(r[start]!); b = num(r[start + 1]!);
    const zc = r[start + 2];
    z = isNum(zc) ? num(zc!) : undefined;
    rest = r.slice(start + (z === undefined ? 2 : 3));
    let x = a, y = b;
    if (order === 'PNEZD' || (order === 'auto' && Math.abs(a) > 1_000_000 && Math.abs(b) < 1_000_000)) { x = b; y = a; }
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    out.push({ id, x, y, z, code: rest.join(' ').trim() });
  });
  return out;
}

/** Códigos del levantamiento con su número de puntos, en orden de aparición. */
export function surveyCodes(points: SurveyPoint[]): { code: string; count: number }[] {
  const m = new Map<string, number>();
  for (const p of points) m.set(p.code, (m.get(p.code) ?? 0) + 1);
  return [...m].map(([code, count]) => ({ code, count }));
}

export type SurveyRole = 'parcela' | 'edificio' | 'piscina' | 'ignorar';

/** Papel sugerido por el código (LIN, LIND, PARC → parcela; EDI, CONS, CASA → edificio; PISC → piscina). */
export function guessRole(code: string): SurveyRole {
  const c = code.toUpperCase();
  if (/^(LIN|LND|LIND|PAR|PARC|LIM|L\d|VAL|MUR|MURO)/.test(c)) return 'parcela';
  if (/^(EDI|ED\d|CON|CASA|NAV|VIV|ALM|COB)/.test(c)) return 'edificio';
  if (/^(PIS|PSC)/.test(c)) return 'piscina';
  return 'ignorar';
}

/** Forma un recinto con los puntos de cada código (en el orden del fichero). */
export function surveyToPolygons(points: SurveyPoint[], roles: Record<string, SurveyRole>): { code: string; role: Exclude<SurveyRole, 'ignorar'>; polygons: Polygon[]; points: number }[] {
  const out: { code: string; role: Exclude<SurveyRole, 'ignorar'>; polygons: Polygon[]; points: number }[] = [];
  for (const { code } of surveyCodes(points)) {
    const role = roles[code] ?? 'ignorar';
    if (role === 'ignorar') continue;
    let ring: Point[] = points.filter((p) => p.code === code).map((p) => [p.x, p.y]);
    // Quita repetidos consecutivos y el cierre.
    ring = ring.filter((p, i) => i === 0 || Math.hypot(p[0] - ring[i - 1]![0], p[1] - ring[i - 1]![1]) > 0.001);
    if (ring.length > 3 && Math.hypot(ring[0]![0] - ring[ring.length - 1]![0], ring[0]![1] - ring[ring.length - 1]![1]) < 0.001) ring.pop();
    if (ring.length < 3) continue;
    out.push({ code, role, polygons: [{ exterior: ring, interiors: [] }], points: ring.length });
  }
  return out;
}
