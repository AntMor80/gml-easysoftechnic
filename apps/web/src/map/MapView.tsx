import { useEffect, useRef, useState } from 'react';
import { lineTarget } from '../lib/lineTarget';
import OlMap from 'ol/Map';
import View from 'ol/View';
import TileLayer from 'ol/layer/Tile';
import LayerGroup from 'ol/layer/Group';
import type Layer from 'ol/layer/Layer';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import ImageLayer from 'ol/layer/Image';
import ImageWMS from 'ol/source/ImageWMS';
import XYZ from 'ol/source/XYZ';
import Feature from 'ol/Feature';
import { MultiPolygon, Point as OlPoint } from 'ol/geom';
import { Circle, Fill, Stroke, Style, Text } from 'ol/style';
import { register } from 'ol/proj/proj4';
import { transform } from 'ol/proj';
import { ScaleLine } from 'ol/control';
import { Draw, Modify, Snap } from 'ol/interaction';
import LineString from 'ol/geom/LineString';
import OlPolygon from 'ol/geom/Polygon';
import { getLength } from 'ol/sphere';
import type { Polygon } from '@gml/core';
import proj4 from 'proj4';
import { CRS_DEFS, closeRing } from '@gml/core';
import type { Item, Role } from '../lib/state';
import { historicLayer, makeOverlay, type OverlayId } from './overlays';
import type { AfeccionLayer } from '@gml/core';

for (const [code, def] of Object.entries(CRS_DEFS)) proj4.defs(`EPSG:${code}`, def.proj4);
register(proj4);

export type BaseLayer = 'pnoa' | 'pnoaNombres' | 'ignBase' | 'catastro' | 'esriTopo' | 'esriCalles' | 'esriGris' | 'carto' | 'blanco';

export const BASE_LABELS: Record<BaseLayer, string> = {
  pnoa: 'Ortofoto PNOA',
  pnoaNombres: 'Ortofoto PNOA con calles y nombres',
  ignBase: 'Callejero IGN (mapa base)',
  catastro: 'Catastro (como fondo)',
  esriTopo: 'ArcGIS topográfico',
  esriCalles: 'ArcGIS callejero',
  esriGris: 'ArcGIS gris claro',
  carto: 'Mapa de calles (OpenStreetMap, CARTO)',
  blanco: 'Sin fondo',
};

/**
 * Teselas en caché (WMTS) del IGN: se sirven ya generadas y cargan mucho más rápido
 * que el WMS, que dibuja cada imagen al vuelo.
 */
const ignWmts = (service: string, layer: string, format: string, maxZoom: number, attributions: string) =>
  new TileLayer({
    preload: 2,
    source: new XYZ({
      url: `https://www.ign.es/wmts/${service}?request=GetTile&service=WMTS&VERSION=1.0.0&Layer=${layer}&Style=default&Format=${format}&TileMatrixSet=GoogleMapsCompatible&TileMatrix={z}&TileRow={y}&TileCol={x}`,
      maxZoom,
      attributions,
      crossOrigin: 'anonymous',
    }),
  });

/** Teselas XYZ de mapas base externos (ArcGIS, CARTO). */
const xyz = (url: string, maxZoom: number, attributions: string) =>
  new TileLayer({ preload: 2, source: new XYZ({ url, maxZoom, attributions, crossOrigin: 'anonymous' }) });

const CATASTRO_WMS = 'https://ovc.catastro.meh.es/Cartografia/WMS/ServidorWMS.aspx';
const CATASTRO_PARAMS = { SERVICE: 'WMS', VERSION: '1.1.1', LAYERS: 'Catastro', STYLES: '', FORMAT: 'image/png', TRANSPARENT: 'TRUE' };
// Servicio INSPIRE del Catastro: se usa como respaldo si el WMS principal falla.
const CATASTRO_INSPIRE_WMS = 'https://ovc.catastro.meh.es/cartografia/INSPIRE/spadgcwms.aspx';
const CATASTRO_INSPIRE_PARAMS = { SERVICE: 'WMS', VERSION: '1.1.1', LAYERS: 'CP.CadastralParcel,BU.Building', STYLES: '', FORMAT: 'image/png', TRANSPARENT: 'TRUE' };
const IGN = '© Instituto Geográfico Nacional';
const BASES: Record<BaseLayer, () => Layer[]> = {
  pnoa: () => [ignWmts('pnoa-ma', 'OI.OrthoimageCoverage', 'image/jpeg', 20, `PNOA ${IGN}`)],
  pnoaNombres: () => [
    ignWmts('pnoa-ma', 'OI.OrthoimageCoverage', 'image/jpeg', 20, `PNOA ${IGN}`),
    // Capa transparente con viales, nombres y toponimia del IGN, pensada para ir sobre la ortofoto.
    ignWmts('ign-base', 'IGNBaseOrto', 'image/png', 18, `Mapa base ${IGN}`),
  ],
  ignBase: () => [ignWmts('ign-base', 'IGNBaseTodo', 'image/jpeg', 18, `Mapa base ${IGN}`)],
  catastro: () => [
    new ImageLayer({
      source: new ImageWMS({
        url: CATASTRO_WMS,
        params: { ...CATASTRO_PARAMS, TRANSPARENT: 'FALSE' },
        ratio: 1,
        attributions: 'Dirección General del Catastro',
      }),
    }),
  ],
  esriTopo: () => [xyz('https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', 19, 'Esri, HERE, Garmin, © colaboradores de OpenStreetMap, IGN')],
  esriCalles: () => [xyz('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', 19, 'Esri, HERE, Garmin, © colaboradores de OpenStreetMap, IGN')],
  esriGris: () => [xyz('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', 16, 'Esri, HERE, Garmin, © colaboradores de OpenStreetMap')],
  carto: () => [xyz('https://{a-d}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png', 20, '© colaboradores de OpenStreetMap, © CARTO')],
  blanco: () => [],
};

const COLORS: Record<Role, string> = { parcela: '#1f6feb', edificio: '#d9480f', piscina: '#0ca678', referencia: '#e03131' };

function styleFor(role: Role, selected: boolean) {
  const c = COLORS[role];
  return new Style({
    stroke: new Stroke({ color: c, width: selected ? 3 : 2, lineDash: role === 'referencia' ? [6, 4] : undefined }),
    fill: new Fill({ color: role === 'referencia' ? 'rgba(0,0,0,0)' : `${c}${selected ? '40' : '22'}` }),
  });
}

interface Props {
  items: Item[];
  epsg: number;
  selected?: string;
  markers: [number, number][];
  base: BaseLayer;
  catastro: boolean;
  overlays: Record<OverlayId, boolean>;
  /** Capas de afecciones sectoriales activas (WMS). */
  afecciones?: AfeccionLayer[];
  historic: string;
  historicOpacity: number;
  onSelect: (uid?: string) => void;
  onMapClick?: (p: [number, number]) => void;
  fitKey: number;
  /** Modo de trabajo del mapa. */
  mode?: MapMode;
  /** Geometría editada del recinto seleccionado (en el sistema de trabajo). */
  onGeometry?: (uid: string, polygons: Polygon[]) => void;
  /** Recinto dibujado nuevo (en el sistema de trabajo). */
  onDrawn?: (polygons: Polygon[]) => void;
  /** Línea dibujada (segregación por línea). */
  onLine?: (line: [number, number][]) => void;
  onMode?: (m: MapMode) => void;
  onUndo?: () => void;
  canUndo?: boolean;
}

export type MapMode = 'select' | 'edit' | 'draw' | 'measure' | 'line';

/** Quita el punto de cierre repetido de un anillo. */
const openRing = (r: [number, number][]) =>
  r.length > 1 && r[0]![0] === r[r.length - 1]![0] && r[0]![1] === r[r.length - 1]![1] ? r.slice(0, -1) : r;

export function MapView({ items, epsg, selected, markers, base, catastro, overlays, afecciones = [], historic, historicOpacity, onSelect, onMapClick, fitKey, mode = 'select', onGeometry, onDrawn, onLine, onMode, onUndo, canUndo }: Props) {
  const editSrc = useRef(new VectorSource());
  const drawSrc = useRef(new VectorSource());
  const [measure, setMeasure] = useState('');
  const div = useRef<HTMLDivElement>(null);
  const map = useRef<OlMap>();
  const vector = useRef(new VectorSource());
  const baseLayer = useRef<LayerGroup>();
  // El Catastro se pide como una sola imagen por vista (menos peticiones que en teselas).
  const catLayer = useRef(
    new ImageLayer({
      source: new ImageWMS({
        url: CATASTRO_WMS,
        params: CATASTRO_PARAMS,
        ratio: 1,
        attributions: 'Dirección General del Catastro',
      }),
      zIndex: 1,
      // El WMS del Catastro solo dibuja parcelas a escala de detalle; a menor zoom
      // devuelve imágenes en blanco que tapan la ortofoto.
      minZoom: 15,
    }),
  );
  const [catStatus, setCatStatus] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle');
  const [zoom, setZoom] = useState(6);
  const [cursor, setCursor] = useState<string>('');
  const cb = useRef({ onSelect, onMapClick, epsg, onGeometry, onDrawn, onLine, mode, selected });
  cb.current = { onSelect, onMapClick, epsg, onGeometry, onDrawn, onLine, mode, selected };

  useEffect(() => {
    const m = new OlMap({
      target: div.current!,
      layers: [
        catLayer.current,
        new VectorLayer({ source: vector.current, zIndex: 2 }),
        new VectorLayer({ source: editSrc.current, zIndex: 3 }),
        new VectorLayer({
          source: drawSrc.current,
          zIndex: 4,
          style: new Style({ stroke: new Stroke({ color: '#e8590c', width: 2, lineDash: [6, 4] }), fill: new Fill({ color: 'rgba(232,89,12,0.12)' }) }),
        }),
      ],
      view: new View({ center: transform([-3.7, 40.4], 'EPSG:4326', 'EPSG:3857'), zoom: 6, maxZoom: 21 }),
      controls: [new ScaleLine()],
    });
    m.on('pointermove', (e) => {
      const p = transform(e.coordinate, 'EPSG:3857', `EPSG:${cb.current.epsg}`);
      setCursor(`X ${p[0]!.toFixed(2)}  Y ${p[1]!.toFixed(2)}`);
    });
    m.on('singleclick', (e) => {
      if (cb.current.mode !== 'select' && cb.current.mode !== 'edit') return;
      const f = m.forEachFeatureAtPixel(e.pixel, (f) => f, { hitTolerance: 3 });
      cb.current.onSelect((f?.get('uid') as string | undefined) ?? undefined);
      const p = transform(e.coordinate, 'EPSG:3857', `EPSG:${cb.current.epsg}`);
      cb.current.onMapClick?.([p[0]!, p[1]!]);
    });
    const src = catLayer.current.getSource()!;
    src.on('imageloadstart', () => setCatStatus('loading'));
    src.on('imageloadend', () => setCatStatus('ok'));
    let fallback = false;
    src.on('imageloaderror', () => {
      if (!fallback) {
        // Primer fallo: probamos el servicio INSPIRE del Catastro antes de dar error.
        fallback = true;
        src.setUrl(CATASTRO_INSPIRE_WMS);
        src.updateParams(CATASTRO_INSPIRE_PARAMS);
        return;
      }
      setCatStatus('error');
    });
    m.getView().on('change:resolution', () => setZoom(m.getView().getZoom() ?? 0));
    map.current = m;
    (window as unknown as { __gmlMap?: OlMap }).__gmlMap = m; // para pruebas automáticas
    return () => m.setTarget(undefined);
  }, []);

  useEffect(() => {
    const m = map.current!;
    if (baseLayer.current) m.removeLayer(baseLayer.current);
    baseLayer.current = new LayerGroup({ layers: BASES[base](), zIndex: 0 });
    m.addLayer(baseLayer.current);
  }, [base]);

  useEffect(() => catLayer.current.setVisible(catastro), [catastro]);

  // Capas superpuestas: se crean la primera vez que se activan y luego solo se muestran u ocultan.
  const overlayLayers = useRef<Partial<Record<OverlayId, Layer>>>({});
  useEffect(() => {
    const m = map.current!;
    for (const id of Object.keys(overlays) as OverlayId[]) {
      if (id === 'historica') continue;
      let l = overlayLayers.current[id];
      if (overlays[id] && !l) {
        l = makeOverlay(id);
        overlayLayers.current[id] = l;
        m.addLayer(l);
      }
      l?.setVisible(overlays[id]);
    }
  }, [overlays]);

  // Afecciones: una imagen WMS por servicio, semitransparente, encima del fondo.
  const afecLayers = useRef(new Map<string, ImageLayer<ImageWMS>>());
  useEffect(() => {
    const m = map.current!;
    const want = new Map(afecciones.map((a) => [`${a.url}|${a.layers}`, a]));
    for (const [k, l] of afecLayers.current) if (!want.has(k)) { m.removeLayer(l); afecLayers.current.delete(k); }
    let z = 0.9;
    for (const [k, a] of want) {
      if (afecLayers.current.has(k)) continue;
      const l = new ImageLayer({
        zIndex: (z += 0.01),
        opacity: 0.75,
        source: new ImageWMS({ url: a.url, params: { SERVICE: 'WMS', VERSION: '1.1.1', LAYERS: a.layers, STYLES: '', FORMAT: 'image/png', TRANSPARENT: 'TRUE' }, ratio: 1, attributions: a.attribution }),
      });
      afecLayers.current.set(k, l);
      m.addLayer(l);
    }
  }, [afecciones]);

  const histLayer = useRef<ImageLayer<ImageWMS>>();
  useEffect(() => {
    const m = map.current!;
    if (histLayer.current) m.removeLayer(histLayer.current);
    histLayer.current = undefined;
    if (overlays.historica && historic) {
      histLayer.current = historicLayer(historic);
      histLayer.current.setOpacity(historicOpacity);
      m.addLayer(histLayer.current);
    }
    // La opacidad se ajusta aparte para no recargar la imagen al mover el control.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlays.historica, historic]);
  useEffect(() => histLayer.current?.setOpacity(historicOpacity), [historicOpacity]);

  useEffect(() => {
    const src = vector.current;
    src.clear();
    editSrc.current.clear();
    const proj = `EPSG:${epsg}`;
    const tr = (p: [number, number]) => transform(p, proj, 'EPSG:3857');
    for (const it of items) {
      if (!it.visible) continue;
      const geom = new MultiPolygon(it.polygons.map((p) => [p.exterior, ...p.interiors].map((r) => closeRing(r).map(tr))));
      const f = new Feature({ geometry: geom, uid: it.uid });
      f.setStyle(styleFor(it.role, it.uid === selected));
      // En modo edición el recinto seleccionado va a su propia capa, que es la que se puede modificar.
      (mode === 'edit' && it.uid === selected ? editSrc.current : src).addFeature(f);
      if (it.uid === selected) {
        it.polygons.forEach((p) =>
          closeRing(p.exterior).slice(0, -1).forEach((v, i) => {
            const vf = new Feature({ geometry: new OlPoint(tr(v)) });
            vf.setStyle(new Style({
              image: new Circle({ radius: 3.5, fill: new Fill({ color: COLORS[it.role] }), stroke: new Stroke({ color: '#fff', width: 1 }) }),
              text: new Text({ text: String(i + 1), offsetX: 9, offsetY: -9, font: '600 12px system-ui', fill: new Fill({ color: '#111' }), stroke: new Stroke({ color: '#fff', width: 3 }) }),
            }));
            src.addFeature(vf);
          }),
        );
      }
    }
    for (const m of markers) {
      const mf = new Feature({ geometry: new OlPoint(tr(m)) });
      mf.setStyle(new Style({ image: new Circle({ radius: 10, stroke: new Stroke({ color: '#e03131', width: 3 }) }) }));
      src.addFeature(mf);
    }
  }, [items, epsg, selected, markers, mode]);

  // Herramientas de edición: se recrean al cambiar de modo.
  useEffect(() => {
    const m = map.current!;
    const added: (Modify | Draw | Snap)[] = [];
    const toWork = (c: number[]) => {
      const p = transform(c, 'EPSG:3857', `EPSG:${cb.current.epsg}`);
      return [p[0]!, p[1]!] as [number, number];
    };
    const geomToPolygons = (g: MultiPolygon | OlPolygon): Polygon[] => {
      const polys = g instanceof MultiPolygon ? g.getCoordinates() : [g.getCoordinates()];
      return polys.map((rings) => ({
        exterior: openRing(rings[0]!.map(toWork)),
        interiors: rings.slice(1).map((r) => openRing(r.map(toWork))),
      }));
    };
    setMeasure('');
    drawSrc.current.clear();
    if (mode === 'edit') {
      // Mover: arrastrar un vértice. Añadir: arrastrar desde un lado. Borrar: Alt + clic en el vértice.
      const mod = new Modify({ source: editSrc.current, pixelTolerance: 10 });
      mod.on('modifyend', (e) => {
        const f = e.features.item(0);
        const uid = f?.get('uid') as string | undefined;
        if (uid) cb.current.onGeometry?.(uid, geomToPolygons(f!.getGeometry() as MultiPolygon));
      });
      added.push(mod);
    }
    if (mode === 'draw' || mode === 'measure' || mode === 'line') {
      const draw = new Draw({ source: drawSrc.current, type: mode === 'draw' ? 'Polygon' : mode === 'line' ? 'LineString' : 'LineString' });
      draw.on('drawstart', (e) => {
        drawSrc.current.clear();
        if (mode === 'measure') {
          e.feature.getGeometry()!.on('change', (ev) => {
            const g = ev.target as LineString;
            setMeasure(`${(getLength(g) ).toFixed(2)} m`);
          });
        }
      });
      draw.on('drawend', (e) => {
        const g = e.feature.getGeometry()!;
        if (mode === 'draw') {
          cb.current.onDrawn?.(geomToPolygons(g as OlPolygon));
          setTimeout(() => drawSrc.current.clear(), 0);
        } else if (mode === 'line') {
          cb.current.onLine?.((g as LineString).getCoordinates().map(toWork));
        } else {
          const line = g as LineString;
          const coords = line.getCoordinates();
          const closed = coords.length > 3 ? new OlPolygon([[...coords, coords[0]!]]) : undefined;
          // Medidas en el sistema de trabajo (UTM): distancias reales en el terreno de la proyección.
          const w = coords.map(toWork);
          let len = 0;
          for (let i = 1; i < w.length; i++) len += Math.hypot(w[i]![0] - w[i - 1]![0], w[i]![1] - w[i - 1]![1]);
          let area = 0;
          for (let i = 0; i < w.length; i++) { const a = w[i]!; const b = w[(i + 1) % w.length]!; area += a[0] * b[1] - b[0] * a[1]; }
          setMeasure(`Longitud ${len.toFixed(2)} m${closed ? ` · Superficie cerrando el contorno ${Math.abs(area / 2).toFixed(2)} m²` : ''}`);
        }
      });
      added.push(draw);
    }
    if (mode !== 'select') {
      // Ajuste a vértices y lados de los demás recintos (medianeras exactas).
      added.push(new Snap({ source: vector.current, pixelTolerance: 12 }), new Snap({ source: editSrc.current, pixelTolerance: 12 }));
    }
    added.forEach((i) => m.addInteraction(i));
    return () => added.forEach((i) => m.removeInteraction(i));
  }, [mode]);

  useEffect(() => {
    const ext = vector.current.getExtent();
    if (fitKey && isFinite(ext[0]!)) map.current?.getView().fit(ext, { padding: [60, 60, 60, 60], maxZoom: 21, duration: 300 });
  }, [fitKey]);

  return (
    <div className="map-wrap">
      <div ref={div} className="map" />
      <div className="cursor">{cursor} · EPSG:{epsg}</div>
      {onMode && (
        <div className="map-tools">
          {([['select', 'Seleccionar'], ['edit', 'Editar vértices'], ['draw', 'Dibujar recinto'], ['measure', 'Medir']] as [MapMode, string][]).map(([k, l]) => (
            <button key={k} className={mode === k ? 'on' : ''} onClick={() => onMode(k)}>{l}</button>
          ))}
          <button disabled={!canUndo} onClick={onUndo} title="Ctrl+Z">Deshacer</button>
        </div>
      )}
      {mode !== 'select' && (
        <div className="map-hint">
          {mode === 'edit' && (selected ? 'Arrastra un vértice para moverlo · arrastra desde un lado para añadir uno · Alt + clic en un vértice para borrarlo · se ajusta a los recintos vecinos' : 'Pulsa un recinto para editarlo')}
          {mode === 'draw' && 'Pulsa en cada vértice · doble clic para terminar · se ajusta a los recintos vecinos'}
          {mode === 'line' && (lineTarget.current === 'shift' ? 'Par de puntos: pulsa el punto del Catastro y haz doble clic en su posición correcta. Repite para cada par; Esc para terminar' : 'Dibuja la línea de división: pulsa en cada punto y doble clic para terminar')}
          {mode === 'measure' && (measure || 'Pulsa en cada punto · doble clic para terminar')}
        </div>
      )}
      {catastro && (
        <div className={`cat-status ${catStatus === 'error' ? 'err' : ''}`}>
          {zoom < 15
            ? 'Catastro: acércate para verlo'
            : catStatus === 'loading'
              ? 'Catastro: cargando…'
              : catStatus === 'error'
                ? 'Catastro: el servidor no responde (puede estar saturado)'
                : 'Catastro'}
        </div>
      )}
    </div>
  );
}
