import { unzipSync, strFromU8 } from 'fflate';
import { orientPolygon, ringsToPolygons, signedArea } from '../geometry.js';
import { CRS_DEFS, transformPolygon } from '../crs.js';
import type { Point, Polygon, Ring } from '../types.js';
import type { ExportFeature } from '../export/features.js';

export interface VectorImport {
  features: ExportFeature[];
  warnings: string[];
}

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const text = (xml: string, tag: string) => {
  const m = new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'i').exec(xml);
  return m ? decode(m[1]!.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim() : undefined;
};
const all = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'gi'))].map((m) => m[1]!);
const coords = (s: string): Ring =>
  s.trim().split(/\s+/).map((t) => t.split(',').map(Number)).filter((c) => c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1])).map((c) => [c[0]!, c[1]!] as Point);

/** Lee los polígonos de un KML (lon, lat WGS84) y los pasa al sistema indicado. Las líneas cerradas también cuentan. */
export function parseKml(kml: string, toEpsg: number): VectorImport {
  const warnings: string[] = [];
  const features: ExportFeature[] = [];
  let skipped = 0;
  all(kml, 'Placemark').forEach((pm, i) => {
    const polygons: Polygon[] = all(pm, 'Polygon').map((pg) => {
      const outer = text(text(pg, 'outerBoundaryIs') ?? '', 'coordinates') ?? '';
      const inner = all(pg, 'innerBoundaryIs').map((b) => coords(text(b, 'coordinates') ?? ''));
      return { exterior: coords(outer), interiors: inner.filter((r) => r.length >= 3) };
    }).filter((p) => p.exterior.length >= 3);
    for (const ls of [...all(pm, 'LineString'), ...all(pm, 'LinearRing').filter(() => !/Polygon/i.test(pm))]) {
      const r = coords(text(ls, 'coordinates') ?? '');
      const a = r[0], b = r[r.length - 1];
      if (r.length >= 4 && a && b && Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) polygons.push({ exterior: r, interiors: [] });
      else skipped++;
    }
    if (!polygons.length) return;
    const props: Record<string, string> = {};
    for (const d of pm.matchAll(/<(?:\w+:)?(?:Data|SimpleData)\b[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/(?:\w+:)?(?:Data|SimpleData)>/gi)) {
      props[d[1]!] = decode((text(d[2]!, 'value') ?? d[2]!).replace(/<[^>]+>/g, '')).trim();
    }
    const name = text(pm.replace(/<(?:\w+:)?ExtendedData[\s\S]*?<\/(?:\w+:)?ExtendedData>/gi, ''), 'name');
    features.push({ id: name || `KML_${i + 1}`, polygons: polygons.map((p) => orientPolygon(transformPolygon(p, 4326, toEpsg))), properties: props });
  });
  if (skipped) warnings.push(`Se han ignorado ${skipped} línea(s) abiertas o puntos.`);
  if (!features.length) warnings.push('El KML no contiene polígonos.');
  return { features, warnings };
}

/** KMZ: ZIP con un KML dentro (normalmente doc.kml). */
export function parseKmz(bytes: Uint8Array, toEpsg: number): VectorImport {
  const files = unzipSync(bytes);
  const name = Object.keys(files).find((n) => /(^|\/)doc\.kml$/i.test(n)) ?? Object.keys(files).find((n) => /\.kml$/i.test(n));
  if (!name) throw new Error('El KMZ no contiene ningún KML');
  return parseKml(strFromU8(files[name]!), toEpsg);
}

/** EPSG a partir del WKT de un .prj (ETRS89, WGS84 y ED50 en UTM o geográficas). */
export function prjToEpsg(wkt: string): number | undefined {
  const w = wkt.toUpperCase().replace(/\s+/g, '');
  const auth = /AUTHORITY\["EPSG","(\d+)"\]\]$/.exec(w);
  if (auth && CRS_DEFS[Number(auth[1])]) return Number(auth[1]);
  const datum = /ED_?(19)?50|EUROPEAN_DATUM_1950/.test(w) ? 'ed50' : /ETRS|ETRF|REGCAN|GRS_?1980/.test(w) ? 'etrs' : /WGS_?(19)?84/.test(w) ? 'wgs' : undefined;
  if (!w.startsWith('PROJCS')) return datum === 'etrs' ? 4258 : datum === 'wgs' ? 4326 : undefined;
  let zone = Number(/UTM_?ZONE_?(\d{2})/.exec(w)?.[1] ?? /HUSO_?(\d{2})/.exec(w)?.[1] ?? NaN);
  if (!Number.isFinite(zone)) {
    const cm = Number(/CENTRAL_MERIDIAN",?(-?[\d.]+)/.exec(w)?.[1] ?? NaN);
    if (Number.isFinite(cm)) zone = Math.round((cm + 183) / 6);
  }
  if (!Number.isFinite(zone) || !datum) return undefined;
  const code = datum === 'etrs' ? 25800 + zone : datum === 'wgs' ? 32600 + zone : 23000 + zone;
  return CRS_DEFS[code] ? code : undefined;
}

/** Tabla DBF (dBase III) como lista de filas de texto. */
export function readDbf(bytes: Uint8Array, encoding = 'utf-8'): Record<string, string>[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getUint32(4, true), headerLen = dv.getUint16(8, true), recLen = dv.getUint16(10, true);
  let dec: TextDecoder;
  try { dec = new TextDecoder(encoding); } catch { dec = new TextDecoder('utf-8'); }
  const fields: { name: string; len: number }[] = [];
  for (let o = 32; o + 32 <= headerLen && bytes[o] !== 0x0d; o += 32) {
    fields.push({ name: dec.decode(bytes.subarray(o, o + 11)).replace(/\0.*$/s, '').trim(), len: bytes[o + 16]! });
  }
  const rows: Record<string, string>[] = [];
  for (let r = 0; r < n; r++) {
    let o = headerLen + r * recLen + 1;
    const row: Record<string, string> = {};
    for (const f of fields) { row[f.name] = dec.decode(bytes.subarray(o, o + f.len)).trim(); o += f.len; }
    rows.push(row);
  }
  return rows;
}

const ID_FIELDS = /^(REFCAT|REF_?CAT|NATIONALCA|REFERENCIA|ID|NOMBRE|NAME|PARCELA|LOCALID|CODIGO)$/i;

/**
 * Shapefile de polígonos (tipos 5, 15 y 25). Sin .prj se supone que ya está en `toEpsg`.
 * Los anillos se agrupan en recintos e islas por contención.
 */
export function readShapefile(parts: { shp: Uint8Array; dbf?: Uint8Array; prj?: string; cpg?: string }, toEpsg: number): VectorImport {
  const warnings: string[] = [];
  const b = parts.shp;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getInt32(0, false) !== 9994) throw new Error('No es un archivo .shp válido');
  const type = dv.getInt32(32, true);
  if (![5, 15, 25].includes(type)) throw new Error(type === 3 || type === 13 || type === 23 ? 'El Shapefile es de líneas: solo se leen polígonos' : type === 1 || type === 8 ? 'El Shapefile es de puntos: solo se leen polígonos' : `Tipo de Shapefile ${type} no admitido`);
  const from = parts.prj ? prjToEpsg(parts.prj) : undefined;
  if (parts.prj && !from) warnings.push('No se reconoce el sistema del .prj: se supone el sistema de trabajo.');
  if (!parts.prj) warnings.push('Sin archivo .prj: se supone que está en el sistema de trabajo.');
  const rows = parts.dbf ? readDbf(parts.dbf, /1252|latin/i.test(parts.cpg ?? '') ? 'windows-1252' : 'utf-8') : [];
  const idField = rows[0] ? Object.keys(rows[0]).find((k) => ID_FIELDS.test(k)) : undefined;
  const features: ExportFeature[] = [];
  let o = 100, rec = 0;
  while (o + 8 <= b.byteLength) {
    const len = dv.getInt32(o + 4, false) * 2;
    const c = o + 8;
    o = c + len;
    const row = rows[rec];
    rec++;
    if (len < 4 || dv.getInt32(c, true) === 0) continue;
    const nParts = dv.getInt32(c + 36, true), nPts = dv.getInt32(c + 40, true);
    const starts = Array.from({ length: nParts }, (_, i) => dv.getInt32(c + 44 + 4 * i, true));
    const p0 = c + 44 + 4 * nParts;
    const rings: Ring[] = starts.map((s, i) => {
      const e = i + 1 < nParts ? starts[i + 1]! : nPts;
      const r: Ring = [];
      for (let k = s; k < e; k++) r.push([dv.getFloat64(p0 + 16 * k, true), dv.getFloat64(p0 + 16 * k + 8, true)]);
      return r;
    }).filter((r) => r.length >= 4 && Math.abs(signedArea(r)) > 0);
    let polygons = ringsToPolygons(rings);
    if (from && from !== toEpsg) polygons = polygons.map((p) => transformPolygon(p, from, toEpsg));
    const id = (idField && row?.[idField]) || `SHP_${rec}`;
    features.push({ id, polygons: polygons.map(orientPolygon), properties: row });
  }
  if (!features.length) warnings.push('El Shapefile no contiene polígonos.');
  return { features, warnings };
}

/** Shapefile comprimido en ZIP (.shp + .dbf + .prj [+ .cpg]). Si hay varios, se leen todos. */
export function readShapefileZip(bytes: Uint8Array, toEpsg: number): VectorImport {
  const files = unzipSync(bytes);
  const shps = Object.keys(files).filter((n) => /\.shp$/i.test(n) && !/__MACOSX/.test(n));
  if (!shps.length) throw new Error('El ZIP no contiene ningún .shp');
  const out: VectorImport = { features: [], warnings: [] };
  for (const s of shps) {
    const base = s.slice(0, -4);
    const get = (ext: string) => files[Object.keys(files).find((n) => n.toLowerCase() === `${base}.${ext}`.toLowerCase()) ?? ''];
    const r = readShapefile({ shp: files[s]!, dbf: get('dbf'), prj: get('prj') && strFromU8(get('prj')!), cpg: get('cpg') && strFromU8(get('cpg')!) }, toEpsg);
    out.features.push(...r.features);
    out.warnings.push(...r.warnings.map((w) => (shps.length > 1 ? `${s}: ${w}` : w)));
  }
  return out;
}
