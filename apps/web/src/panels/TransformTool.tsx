import { useEffect, useRef, useState } from 'react';
import { CRS_DEFS, SOURCE_CRS, transformPolygon } from '@gml/core';
import type { Action, State } from '../lib/state';
import { loadSavedGrid, saveGrid } from '../lib/grids';

/** Pasar recintos dibujados en otro sistema (ED50, otro huso, geográficas) al de trabajo. */
export function TransformTool({ state, dispatch }: { state: State; dispatch: (a: Action) => void }) {
  const [from, setFrom] = useState(23030);
  const [sel, setSel] = useState<string[]>([]);
  const [grid, setGrid] = useState<string>();
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { void loadSavedGrid().then(setGrid); }, []);
  const isEd50 = from >= 23029 && from <= 23031;

  const apply = () => {
    const items = state.items.filter((i) => sel.includes(i.uid));
    try {
      for (const it of items) {
        dispatch({ type: 'geometry', uid: it.uid, polygons: it.polygons.map((p) => transformPolygon(p, from, state.epsg)) });
        dispatch({ type: 'update', uid: it.uid, patch: { source: `${it.source} (de EPSG:${from})` } });
      }
      dispatch({ type: 'message', kind: 'info', text: `${items.length} recinto(s) transformados de ${CRS_DEFS[from]?.name} a ${CRS_DEFS[state.epsg]?.name}${isEd50 ? (grid ? ' con la rejilla oficial NTv2.' : ' con 7 parámetros (precisión aproximada de 1 m; carga la rejilla del IGN para precisión centimétrica).') : '.'} Se puede deshacer con Ctrl+Z.` });
      setSel([]);
    } catch (e) {
      dispatch({ type: 'message', kind: 'error', text: `No se ha podido transformar: ${(e as Error).message}` });
    }
  };

  return (
    <details className="transform-tool">
      <summary>Transformar coordenadas (ED50, otro huso…)</summary>
      <p className="hint">Si un archivo venía en otro sistema (planos antiguos en ED50, otro huso UTM o coordenadas geográficas), marca sus recintos, elige el sistema en el que están y se pasan al de trabajo ({CRS_DEFS[state.epsg]?.name}).</p>
      <label>Sistema en el que están
        <select value={from} onChange={(e) => setFrom(Number(e.target.value))}>
          {SOURCE_CRS.filter((c) => c.epsg !== state.epsg).map((c) => <option key={c.epsg} value={c.epsg}>{c.name} · EPSG:{c.epsg}</option>)}
        </select>
      </label>
      <div className="checks">
        {state.items.map((i) => <label key={i.uid} className="check"><input type="checkbox" checked={sel.includes(i.uid)} onChange={(e) => setSel(e.target.checked ? [...sel, i.uid] : sel.filter((x) => x !== i.uid))} /> {i.id}</label>)}
      </div>
      {isEd50 && (
        <p className="hint">
          {grid ? <>Rejilla oficial cargada: <strong>{grid}</strong> (precisión centimétrica). </> : <>Sin rejilla, ED50 → ETRS89 se hace con 7 parámetros (error del orden de 1 m). Descarga la rejilla <strong>PENR2009.gsb</strong> del Centro de Descargas del CNIG y cárgala una vez: queda guardada. </>}
          <button className="link" onClick={() => file.current?.click()}>{grid ? 'Cambiar rejilla' : 'Cargar rejilla NTv2 (.gsb)'}</button>
        </p>
      )}
      <button className="primary" disabled={!sel.length} onClick={apply}>Transformar {sel.length || ''} recinto(s)</button>
      <input ref={file} type="file" hidden accept=".gsb" onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = '';
        if (!f) return;
        try { await saveGrid(f.name, await f.arrayBuffer()); setGrid(f.name); dispatch({ type: 'message', kind: 'info', text: `Rejilla ${f.name} cargada y guardada en este equipo.` }); }
        catch (er) { dispatch({ type: 'message', kind: 'error', text: `La rejilla no es válida: ${(er as Error).message}` }); }
      }} />
    </details>
  );
}
