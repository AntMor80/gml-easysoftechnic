import {
  dxfToGeometry, fromGeoJson, linesToPolygons, parseCoordinateText, parseGml, parseKml, parseKmz, readDxf, readShapefile,
  readShapefileZip, ringsToPolygons, type VectorImport,
} from '@gml/core';
import { uid, type Item, type Role } from './state';

export interface LoadResult {
  items: Item[];
  epsg?: number;
  warnings: string[];
}

/** Lee un archivo arrastrado o elegido y lo convierte en recintos. */
/** Archivos que acompañan a un .shp y no se abren por separado. */
export const SHP_SIDECAR = /\.(dbf|shx|prj|cpg|sbn|sbx|qix|qmd|shp\.xml)$/i;

export async function loadFile(file: File, epsg: number, siblings: File[] = []): Promise<LoadResult> {
  const name = file.name;
  const ext = name.split('.').pop()?.toLowerCase();
  const base = name.replace(/\.[^.]+$/, '');
  const vector = (r: VectorImport, role: Role = 'parcela'): LoadResult => ({
    warnings: r.warnings,
    items: r.features.map((f) => ({ uid: uid(), id: f.id, role, polygons: f.polygons, source: name, visible: true, attrs: f.properties as Record<string, string | number | undefined> | undefined })),
  });
  if (ext === 'kml') return vector(parseKml(await file.text(), epsg));
  if (ext === 'kmz') return vector(parseKmz(new Uint8Array(await file.arrayBuffer()), epsg));
  if (ext === 'zip') return vector(readShapefileZip(new Uint8Array(await file.arrayBuffer()), epsg));
  if (ext === 'shp') {
    const side = (e: string) => siblings.find((f) => f.name.toLowerCase() === `${base}.${e}`.toLowerCase());
    const [dbf, prj, cpg] = [side('dbf'), side('prj'), side('cpg')];
    const r = readShapefile({
      shp: new Uint8Array(await file.arrayBuffer()),
      dbf: dbf && new Uint8Array(await dbf.arrayBuffer()),
      prj: prj && (await prj.text()),
      cpg: cpg && (await cpg.text()),
    }, epsg);
    if (!dbf) r.warnings.push('Sin .dbf: no hay atributos. Selecciona a la vez el .shp, el .dbf y el .prj, o un ZIP con todos.');
    return vector(r);
  }
  const text = await file.text();
  if (ext === 'gml' || ext === 'xml') {
    const p = parseGml(text);
    // Edificio con volúmenes: se trabaja con los volúmenes (y sus plantas); la huella total queda de referencia.
    const hasParts = p.features.some((f) => f.kind === 'BuildingPart');
    return {
      epsg: p.epsg,
      warnings: p.warnings,
      items: p.features.map((f, i) => ({
        uid: uid(),
        // Identificadores genéricos (p. ej. "A" de ParCatGML) se sustituyen por el nombre del archivo.
        id: f.localId && f.localId.length >= 3 ? f.localId : p.features.length > 1 ? `${base}_${f.localId ?? i + 1}` : base,
        role: (f.kind === 'Building' ? (hasParts ? 'referencia' : 'edificio') : f.kind === 'BuildingPart' ? 'edificio' : f.kind === 'OtherConstruction' ? 'piscina' : 'parcela') as Role,
        polygons: f.polygons,
        source: name,
        visible: true,
        attrs: f.attributes,
      })),
    };
  }
  if (ext === 'dxf') {
    const dxf = readDxf(text);
    const warnings = Object.entries(dxf.ignored).map(([t, c]) => `Se han ignorado ${c} entidad(es) ${t}.`);
    const items: Item[] = [];
    for (const layer of dxf.layers) {
      const g = dxfToGeometry(dxf, [layer]);
      const fromLines = linesToPolygons(g.lines);
      const polygons = [...ringsToPolygons(g.rings), ...fromLines.polygons];
      if (fromLines.open.length) warnings.push(`Capa ${layer}: ${fromLines.open.length} línea(s) abiertas sin cerrar.`);
      if (polygons.length) {
        const role: Role = /edif|constr|huella|build/i.test(layer) ? 'edificio' : /piscin/i.test(layer) ? 'piscina' : 'parcela';
        items.push({ uid: uid(), id: dxf.layers.length > 1 ? `${base}_${layer}` : base, role, polygons, source: `${name} · capa ${layer}`, visible: true });
      }
    }
    if (!items.length) warnings.push('El DXF no contiene polilíneas cerradas ni líneas que formen recintos.');
    return { items, warnings };
  }
  if (ext === 'geojson' || ext === 'json') {
    const feats = fromGeoJson(text, epsg);
    return { items: feats.map((f) => ({ uid: uid(), id: f.id, role: 'parcela' as Role, polygons: f.polygons, source: name, visible: true })), warnings: [] };
  }
  // TXT / CSV / salida de LIST de AutoCAD
  const rings = parseCoordinateText(text);
  if (!rings.length) return { items: [], warnings: [`No se han encontrado coordenadas en ${name}.`] };
  return { items: [{ uid: uid(), id: base, role: 'parcela', polygons: ringsToPolygons(rings), source: name, visible: true }], warnings: [] };
}
