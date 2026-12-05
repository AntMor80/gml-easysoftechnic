import { useState } from 'react';
import { AFECCIONES, afeccionesReportDefinition, frameLayout, pnoaMapUrl, sheetSvg, wmsMapUrl, type AfeccionLayer, type AfeccionReportRow } from '@gml/core';
import { wmsFetch } from '../lib/mapImages';
import { composeMap } from '../lib/composeMap';
import { pdfBlob } from '../lib/pdf';
import { charge } from '../lib/credits';
import { loadAuthor, LOGO_KEY } from './ReportsPanel';
import type { State } from '../lib/state';
import { checkAfecciones, type AfeccionResult } from '../lib/afecciones';
import { download, safeName } from '../lib/download';

interface Props {
  state: State;
  custom: AfeccionLayer[];
  active: string[];
  setActive: (ids: string[]) => void;
}

/** Afecciones sectoriales: ver las capas oficiales en el mapa y comprobar si tocan la parcela. */
export function AfeccionesPanel({ state, custom, active, setActive }: Props) {
  const all = [...AFECCIONES, ...custom];
  const parcels = state.items.filter((i) => i.role === 'parcela');
  const target = parcels.length ? parcels : state.items.filter((i) => i.role === 'referencia' && (i.uid === state.selected || i.source === 'Catastro · parcela actual'));
  const [busy, setBusy] = useState<number>();
  const [res, setRes] = useState<AfeccionResult[]>();
  const toggle = (id: string) => setActive(active.includes(id) ? active.filter((x) => x !== id) : [...active, id]);
  const groups = [...new Set(all.map((l) => l.group))];

  const run = async () => {
    const layers = all.filter((l) => active.includes(l.id));
    setRes(undefined);
    setBusy(0);
    try { setRes(await checkAfecciones(target.flatMap((i) => i.polygons), state.epsg, layers, setBusy)); } finally { setBusy(undefined); }
  };

  const [pdfBusy, setPdfBusy] = useState(false);
  const [note, setNote] = useState('');
  const pdf = async () => {
    if (!res || !(await charge('informe'))) return;
    setPdfBusy(true); setNote('');
    try {
      const W = 490, H = 280;
      const polys = target.flatMap((i) => i.polygons);
      const layout = frameLayout(polys.flatMap((p) => p.exterior), W, H, 0.6, 120);
      const px = { w: 1200, h: Math.round((1200 * H) / W) };
      const svg = sheetSvg(target.map((i) => ({ polygons: i.polygons, stroke: '#ff1a1a' })), layout);
      const backgrounds: string[] = [];
      const fallos: string[] = [];
      try { backgrounds.push(await wmsFetch(pnoaMapUrl({ bbox: layout.extent, epsg: state.epsg, width: px.w, height: px.h }), true)); } catch { fallos.push('la ortofoto'); }
      const capas = res.filter((r) => r.status === 'afecta').map((r) => r.layer);
      for (const l of capas) {
        try { backgrounds.push(await wmsFetch(wmsMapUrl(l, layout.extent, state.epsg, px.w, px.h), true)); } catch { fallos.push(`«${l.label}»`); }
      }
      const a = loadAuthor();
      const job = state.job ?? {};
      let logo = '';
      try { logo = localStorage.getItem(LOGO_KEY) ?? ''; } catch { /* sin almacenamiento */ }
      const filas: AfeccionReportRow[] = res.map((r) => ({ capa: r.layer.label, organismo: r.layer.attribution, resultado: r.status === 'afecta' ? 'Afecta' : r.status === 'no' ? 'No afecta' : 'No comprobado' }));
      const def = afeccionesReportDefinition({
        autor: { nombre: a.nombre || 'Técnico', titulacion: a.titulacion, colegio: a.colegio, numeroColegiado: a.numeroColegiado, email: a.email, telefono: a.telefono },
        cliente: job.cliente ? { nombre: job.cliente } : undefined,
        referencia: job.referencia || target[0]?.id || 'Sin referencia',
        municipio: job.municipio, provincia: job.provincia, actuacion: job.actuacion, lugar: job.lugar, observaciones: job.observaciones,
        epsg: state.epsg,
        recintos: target.map((i) => ({ id: i.id, polygons: i.polygons })),
        logo: logo || undefined,
        filas,
        plano: backgrounds.length ? await composeMap(backgrounds, svg, W, H) : undefined,
        leyenda: capas.map((l) => l.label),
        mapWidth: W, mapHeight: H,
      });
      download(`${safeName(job.referencia || target[0]?.id || 'parcela')}_afecciones.pdf`, await pdfBlob(def));
      if (fallos.length) setNote(`No se han podido descargar para el plano: ${fallos.join(', ')}.`);
    } finally { setPdfBusy(false); }
  };

  const csv = () => {
    if (!res) return;
    const rows = [['Capa', 'Organismo', 'Resultado'], ...res.map((r) => [r.layer.label, r.layer.attribution, r.status === 'afecta' ? 'Afecta' : r.status === 'no' ? 'No afecta' : 'No comprobado'])];
    download(`${safeName(target[0]?.id ?? 'parcela')}_afecciones.csv`, '﻿' + rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(';')).join('\r\n'), 'text/csv');
  };

  return (
    <>
      <h3>Afecciones sectoriales</h3>
      <p className="hint">Marca las capas para verlas en el mapa y pulsa «Comprobar» para saber si tocan la parcela. Para el planeamiento municipal, añade el servicio WMS de tu comunidad autónoma o ayuntamiento en el menú «Capas».</p>
      {groups.map((g) => (
        <div key={g}>
          <label className="group-label">{g}</label>
          <div className="checks">
            {all.filter((l) => l.group === g).map((l) => (
              <label key={l.id} className="check"><input type="checkbox" checked={active.includes(l.id)} onChange={() => toggle(l.id)} /> {l.label}</label>
            ))}
          </div>
        </div>
      ))}
      <button disabled={!target.length || !active.length || busy !== undefined} onClick={() => void run()}>
        {busy !== undefined ? `Comprobando… (${busy}/${active.length})` : `Comprobar ${active.length || ''} capa(s) en ${target.length ? target.map((t) => t.id).join(', ') : 'la parcela'}`}
      </button>
      {!target.length && <p className="hint">Carga tu parcela o trae la del Catastro para comprobar afecciones.</p>}
      {res && (
        <>
          <table className="mini">
            <thead><tr><th>Capa</th><th>Resultado</th></tr></thead>
            <tbody>
              {res.map((r) => (
                <tr key={r.layer.id}><td>{r.layer.label}</td><td className={r.status === 'afecta' ? 'warn' : r.status === 'no' ? 'ok' : ''} title={r.detail}>{r.status === 'afecta' ? 'Afecta' : r.status === 'no' ? 'No afecta' : 'No comprobado'}</td></tr>
              ))}
            </tbody>
          </table>
          <div className="row-buttons">
            <button className="primary" disabled={pdfBusy} onClick={() => void pdf()}>{pdfBusy ? 'Preparando el informe…' : 'Informe de afecciones (PDF con plano)'}</button>
            <button onClick={csv}>Resultado (CSV)</button>
          </div>
          {note && <p className="hint">{note}</p>}
          <p className="hint">El informe usa los datos del técnico, el cliente y el logo de la pestaña Informes.</p>
          <p className="hint">Comprobación orientativa con los servicios oficiales en los vértices y puntos interiores de la parcela. No sustituye al informe del organismo competente. Las capas marcadas se dibujan también en el plano a escala (pestaña Informes).</p>
        </>
      )}
    </>
  );
}
