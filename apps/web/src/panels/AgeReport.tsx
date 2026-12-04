import { useEffect, useState } from 'react';
import { ageReportDefinition, frameLayout, pnoaMapUrl, sheetSvg, wmsMapUrl, type ReportData } from '@gml/core';
import type { State } from '../lib/state';
import { HISTORIC_FALLBACK, HISTORIC_WMS, loadHistoricFlights } from '../map/overlays';
import { wmsFetch } from '../lib/mapImages';
import { composeMap } from '../lib/composeMap';
import { download } from '../lib/download';
import { pdfBlob } from '../lib/pdf';
import { charge } from '../lib/credits';

const W = 490, H = 290;

/** Informe de antigüedad: vuelos históricos elegidos + ortofoto actual con la edificación encima. */
export function AgeReport({ state, data, base, busy, run }: { state: State; data: () => ReportData; base: string; busy: string; run: (label: string, fn: () => Promise<void>) => void }) {
  const [flights, setFlights] = useState(HISTORIC_FALLBACK);
  const [sel, setSel] = useState<string[]>([HISTORIC_FALLBACK[0]!.name]);
  const [actual, setActual] = useState(true);
  const [conclusion, setConclusion] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => { void loadHistoricFlights().then(setFlights); }, []);
  const target = state.items.filter((i) => i.role === 'edificio' || i.role === 'piscina');
  const items = target.length ? target : state.items.filter((i) => i.role === 'parcela');

  const go = async () => {
    const pts = items.flatMap((i) => i.polygons.flatMap((p) => p.exterior));
    const layout = frameLayout(pts, W, H);
    const svg = sheetSvg([
      ...state.items.filter((i) => i.role === 'parcela' && items[0]?.role !== 'parcela').map((i) => ({ polygons: i.polygons, stroke: '#ffd400' })),
      ...items.map((i) => ({ polygons: i.polygons, stroke: '#ff1a1a' })),
    ], layout);
    const px = { w: 1200, h: Math.round((1200 * H) / W) };
    const imagenes: { titulo: string; img: string }[] = [];
    const fallos: string[] = [];
    const list = flights.filter((f) => sel.includes(f.name));
    for (const f of list) {
      try {
        const img = await wmsFetch(wmsMapUrl({ url: HISTORIC_WMS, layers: f.name }, layout.extent, state.epsg, px.w, px.h).replace('FORMAT=image/png&TRANSPARENT=TRUE', 'FORMAT=image/jpeg&TRANSPARENT=FALSE'), true);
        imagenes.push({ titulo: /^vuelo/i.test(f.title) ? f.title : `Vuelo ${f.title}`, img: await composeMap([img], svg, W, H) });
      } catch { fallos.push(f.title); }
    }
    if (actual) {
      try {
        const img = await wmsFetch(pnoaMapUrl({ bbox: layout.extent, epsg: state.epsg, width: px.w, height: px.h }), true);
        imagenes.push({ titulo: 'Ortofoto PNOA actual', img: await composeMap([img], svg, W, H) });
      } catch { fallos.push('ortofoto actual'); }
    }
    if (!imagenes.length) { setNote('No se ha podido descargar ninguna ortofoto. Comprueba la conexión.'); return; }
    download(`${base}_antiguedad_edificacion.pdf`, await pdfBlob(ageReportDefinition({ ...data(), imagenes, conclusion: conclusion || undefined, mapWidth: W, mapHeight: H })));
    setNote(fallos.length ? `No se han podido descargar: ${fallos.join(', ')}.` : '');
  };

  return (
    <>
      <h3>Antigüedad de la edificación (PDF)</h3>
      <p className="hint">Muestra la edificación sobre los vuelos que elijas y sobre la ortofoto actual, para acreditar desde cuándo existe. Usa los recintos con papel «edificio» o «piscina» (si no hay, la parcela).</p>
      <div className="checks scroll-checks">
        {flights.map((f) => (
          <label key={f.name} className="check"><input type="checkbox" checked={sel.includes(f.name)} onChange={(e) => setSel(e.target.checked ? [...sel, f.name] : sel.filter((x) => x !== f.name))} /> {f.title}</label>
        ))}
      </div>
      <label className="check"><input type="checkbox" checked={actual} onChange={(e) => setActual(e.target.checked)} /> Incluir la ortofoto actual</label>
      <textarea rows={2} placeholder="Conclusión (opcional: si la dejas vacía se pone un texto tipo)" value={conclusion} onChange={(e) => setConclusion(e.target.value)} />
      <button disabled={!items.length || (!sel.length && !actual) || !!busy} onClick={() => run('antiguedad', async () => { if (await charge('informe')) await go(); })}>{busy === 'antiguedad' ? 'Descargando vuelos…' : 'Informe de antigüedad (PDF)'}</button>
      {note && <p className="hint">{note}</p>}
    </>
  );
}
