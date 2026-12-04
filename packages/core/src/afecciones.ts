/**
 * Afecciones sectoriales: catálogo de servicios WMS oficiales (dominio público hidráulico,
 * costas, zonas inundables, carreteras, vías pecuarias, Red Natura 2000…) y consultas
 * GetFeatureInfo para saber si tocan una parcela. Sin dependencias: lo usa también el servidor.
 */

export interface AfeccionLayer {
  id: string;
  label: string;
  group: string;
  url: string;
  layers: string;
  attribution: string;
}

const MITECO = 'Ministerio para la Transición Ecológica (MITECO)';
const IGN = 'Instituto Geográfico Nacional';

export const AFECCIONES: AfeccionLayer[] = [
  { id: 'dph', group: 'Aguas', label: 'Dominio público hidráulico (cartográfico)', url: 'https://gis.miteco.gob.es/geoserver/agua/DPH_Estimado/wms', layers: 'DPH_Estimado', attribution: MITECO },
  { id: 'dphDeslinde', group: 'Aguas', label: 'Dominio público hidráulico deslindado', url: 'https://gis.miteco.gob.es/geoserver/agua/DPH_Deslindado/wms', layers: 'DPH_Deslindado', attribution: MITECO },
  { id: 'inundable100', group: 'Aguas', label: 'Zona inundable (100 años)', url: 'https://gis.miteco.gob.es/geoserver/agua/Zi_laminas_q100/wms', layers: 'Zi_laminas_q100', attribution: MITECO },
  { id: 'inundable500', group: 'Aguas', label: 'Zona inundable (500 años)', url: 'https://gis.miteco.gob.es/geoserver/agua/Zi_laminas_q500/wms', layers: 'Zi_laminas_q500', attribution: MITECO },
  { id: 'hidrografia', group: 'Aguas', label: 'Ríos y masas de agua', url: 'https://servicios.idee.es/wms-inspire/hidrografia', layers: 'HY.PhysicalWaters.Waterbodies,HY.Network', attribution: IGN },
  { id: 'dpmt', group: 'Costas', label: 'Deslinde del dominio público marítimo-terrestre', url: 'https://gis.miteco.gob.es/geoserver/costas/dominio_publico_maritimo_terrestre/wms', layers: 'dominio_publico_maritimo_terrestre', attribution: MITECO },
  { id: 'carreteras', group: 'Infraestructuras', label: 'Carreteras y ferrocarriles', url: 'https://servicios.idee.es/wms-inspire/transportes', layers: 'TN.RoadTransportNetwork.RoadLink,TN.RailTransportNetwork.RailwayLink', attribution: IGN },
  { id: 'viasPecuarias', group: 'Medio natural', label: 'Vías pecuarias', url: 'https://iepnb.gob.es/geoserver/vias_pecuarias/rgvp_2024/wms', layers: 'rgvp_2024', attribution: MITECO },
  { id: 'redNatura', group: 'Medio natural', label: 'Red Natura 2000 (LIC/ZEC y ZEPA)', url: 'https://iepnb.gob.es/geoserver/RN2000/rn2000/wms', layers: 'rn2000', attribution: MITECO },
];

/** Servidores a los que el servidor y el escritorio pueden reenviar consultas. */
export const AFECCION_HOSTS = ['gis.miteco.gob.es', 'iepnb.gob.es', 'servicios.idee.es', 'www.ign.es'];

export function wmsMapUrl(l: Pick<AfeccionLayer, 'url' | 'layers'>, bbox: [number, number, number, number], epsg: number, width: number, height: number): string {
  const sep = l.url.includes('?') ? '&' : '?';
  return `${l.url}${sep}SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=${encodeURIComponent(l.layers)}&STYLES=&FORMAT=image/png&TRANSPARENT=TRUE&SRS=EPSG:${epsg}&BBOX=${bbox.join(',')}&WIDTH=${Math.round(width)}&HEIGHT=${Math.round(height)}`;
}

/** Consulta de un píxel (x, y) de una imagen de width × height que cubre bbox. */
export function wmsInfoUrl(l: Pick<AfeccionLayer, 'url' | 'layers'>, bbox: [number, number, number, number], epsg: number, size: number, x: number, y: number, format = 'application/json'): string {
  const sep = l.url.includes('?') ? '&' : '?';
  const q = encodeURIComponent(l.layers);
  return `${l.url}${sep}SERVICE=WMS&VERSION=1.1.1&REQUEST=GetFeatureInfo&LAYERS=${q}&QUERY_LAYERS=${q}&STYLES=&SRS=EPSG:${epsg}&BBOX=${bbox.join(',')}&WIDTH=${size}&HEIGHT=${size}&X=${Math.round(x)}&Y=${Math.round(y)}&INFO_FORMAT=${encodeURIComponent(format)}&FEATURE_COUNT=5`;
}

/** ¿La respuesta de GetFeatureInfo contiene algún elemento? undefined si no se entiende. */
export function infoHasFeatures(text: string): boolean | undefined {
  const t = text.trim();
  if (!t) return false;
  if (t.startsWith('{')) {
    try { const j = JSON.parse(t) as { features?: unknown[] }; return Array.isArray(j.features) ? j.features.length > 0 : undefined; } catch { return undefined; }
  }
  if (/ServiceException/i.test(t)) return undefined;
  if (/featureMember|<gml:|FIELDS /i.test(t)) return /featureMember|FIELDS /i.test(t);
  if (/<table/i.test(t)) return /<td/i.test(t);
  if (/<html/i.test(t)) return /<td|<li/i.test(t);
  return /\S/.test(t.replace(/no features were found|no se han encontrado/gi, '')) ? true : false;
}

export function isAllowedAfeccionUrl(url: string): boolean {
  try { const u = new URL(url); return u.protocol === 'https:' && AFECCION_HOSTS.includes(u.hostname); } catch { return false; }
}
