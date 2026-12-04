import { useState } from 'react';
import { AFECCIONES, type AfeccionLayer } from '@gml/core';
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
          <button onClick={csv}>Descargar resultado (CSV)</button>
          <p className="hint">Comprobación orientativa con los servicios oficiales en los vértices y puntos interiores de la parcela. No sustituye al informe del organismo competente. Las capas marcadas se dibujan también en el plano a escala (pestaña Informes).</p>
        </>
      )}
    </>
  );
}
