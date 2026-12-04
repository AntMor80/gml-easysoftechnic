import { useEffect, useState } from 'react';
import { aggregate, closeRing, splitByArea, splitByLine, splitEqual, totalArea, type Polygon } from '@gml/core';
import { uid, type Action, type Item, type State } from '../lib/state';
import type { MapMode } from '../map/MapView';
import { lineTarget } from '../lib/lineTarget';
import { ShiftPanel } from './ShiftPanel';

type Method = 'linea' | 'superficie' | 'iguales';

interface Props {
  state: State;
  dispatch: React.Dispatch<Action>;
  setMode: (m: MapMode) => void;
  mode?: MapMode;
}

const m2 = (n: number) => `${n.toFixed(2).replace('.', ',')} m²`;

export function OperationsPanel({ state, dispatch, setMode, mode }: Props) {
  const parcels = state.items.filter((i) => i.role === 'parcela' || i.role === 'referencia');
  const [src, setSrc] = useState<string>(state.selected && parcels.some((p) => p.uid === state.selected) ? state.selected : parcels[0]?.uid ?? '');
  const item = state.items.find((i) => i.uid === src);
  const [method, setMethod] = useState<Method>('superficie');
  const [area, setArea] = useState('');
  const [parts, setParts] = useState('2');
  const [side, setSide] = useState(0);
  const [keep, setKeep] = useState(true);
  const [joinSel, setJoinSel] = useState<string[]>([]);
  const [joinId, setJoinId] = useState('AGRUPACION');
  const [last, setLast] = useState<{ id: string; area: number }[]>();

  useEffect(() => {
    if (state.selected && parcels.some((p) => p.uid === state.selected)) setSrc(state.selected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.selected]);

  const err = (e: unknown) => dispatch({ type: 'message', kind: 'error', text: (e as Error).message });

  /** Crea las parcelas resultantes y deja la original como «finca matriz» de referencia. */
  const publish = (orig: Item[], results: { id: string; polygons: Polygon[] }[], what: string) => {
    const items: Item[] = results.map((r) => ({ uid: uid(), id: r.id, role: 'parcela', polygons: r.polygons, source: `${what} de ${orig.map((o) => o.id).join(' + ')}`, visible: true }));
    for (const o of orig) {
      if (keep) dispatch({ type: 'update', uid: o.uid, patch: { role: 'referencia' } });
      else dispatch({ type: 'remove', uid: o.uid });
    }
    dispatch({ type: 'add', items });
    setLast(results.map((r) => ({ id: r.id, area: totalArea(r.polygons) })));
    dispatch({ type: 'message', kind: 'info', text: `${what}: ${results.length} parcela(s) nuevas. ${keep ? 'La original queda como referencia (finca matriz).' : ''} Revisa sus identificadores en Archivos.` });
  };

  // Línea dibujada en el mapa (modo «línea»).
  useEffect(() => {
    const on = (e: Event) => {
      if (lineTarget.current !== 'split') return;
      const line = (e as CustomEvent<[number, number][]>).detail;
      setMode('select');
      if (!item) return;
      try {
        const { left, right } = splitByLine(item.polygons, line);
        publish([item], [{ id: `${item.id}_A`, polygons: left }, { id: `${item.id}_B`, polygons: right }], 'Segregación por línea');
      } catch (er) {
        err(er);
      }
    };
    window.addEventListener('gml-line', on);
    return () => window.removeEventListener('gml-line', on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item, keep]);

  const sides = item ? closeRing(item.polygons[0]!.exterior).length - 1 : 0;
  const total = item ? totalArea(item.polygons) : 0;

  const run = () => {
    if (!item) return;
    try {
      if (method === 'superficie') {
        const a = Number(area.replace(',', '.'));
        const r = splitByArea(item.polygons, a, side);
        publish([item], [{ id: `${item.id}_SEG`, polygons: r.segregated }, { id: `${item.id}_RESTO`, polygons: r.rest }], 'Segregación');
      } else if (method === 'iguales') {
        const r = splitEqual(item.polygons, Number(parts), side);
        publish([item], r.map((polygons, i) => ({ id: `${item.id}_${i + 1}`, polygons })), 'División');
      }
    } catch (e) {
      err(e);
    }
  };

  const join = () => {
    const sel = state.items.filter((i) => joinSel.includes(i.uid));
    try {
      const polygons = aggregate(sel.map((i) => i.polygons));
      if (polygons.length > 1) dispatch({ type: 'message', kind: 'info', text: 'Las parcelas no son contiguas: el resultado tiene varios recintos.' });
      publish(sel, [{ id: joinId || 'AGRUPACION', polygons }], 'Agregación');
      setJoinSel([]);
    } catch (e) {
      err(e);
    }
  };

  return (
    <div className="panel">
      <h3>Segregar o dividir</h3>
      {!parcels.length && <p className="hint">Carga o dibuja una parcela primero.</p>}
      <label>Parcela
        <select value={src} onChange={(e) => setSrc(e.target.value)}>
          {parcels.map((p) => <option key={p.uid} value={p.uid}>{p.id} · {m2(totalArea(p.polygons))}</option>)}
        </select>
      </label>
      <label>Método
        <select value={method} onChange={(e) => setMethod(e.target.value as Method)}>
          <option value="superficie">Segregar una superficie exacta</option>
          <option value="iguales">Dividir en partes iguales</option>
          <option value="linea">Dividir por una línea dibujada en el mapa</option>
        </select>
      </label>
      {method !== 'linea' && (
        <label>Línea de división paralela al lado
          <select value={side} onChange={(e) => setSide(Number(e.target.value))}>
            {Array.from({ length: sides }, (_, i) => <option key={i} value={i}>{i + 1} – {i + 2 > sides ? 1 : i + 2}</option>)}
          </select>
        </label>
      )}
      {method === 'superficie' && (
        <label>Superficie a segregar (m²), contigua a ese lado
          <input value={area} placeholder={`menos de ${total.toFixed(2)}`} onChange={(e) => setArea(e.target.value.replace(/[^\d.,]/g, ''))} />
        </label>
      )}
      {method === 'iguales' && (
        <label>Número de partes
          <input type="number" min={2} max={50} value={parts} onChange={(e) => setParts(e.target.value)} />
        </label>
      )}
      <label className="check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Conservar la parcela original como referencia (finca matriz)</label>
      {method === 'linea' ? (
        <button className="primary" disabled={!item} onClick={() => { lineTarget.current = 'split'; setMode('line'); }}>Dibujar la línea en el mapa</button>
      ) : (
        <button className="primary" disabled={!item || (method === 'superficie' && !area)} onClick={run}>{method === 'superficie' ? 'Segregar' : 'Dividir'}</button>
      )}
      <p className="hint">Los números de lado son los de los vértices del recinto (pestaña Vértices). Las líneas dibujadas se prolongan solas hasta los bordes y se ajustan a los vértices existentes.</p>

      {last && (
        <table className="grid">
          <thead><tr><th>Resultado</th><th className="n">Superficie</th></tr></thead>
          <tbody>
            {last.map((r) => <tr key={r.id}><td>{r.id}</td><td className="n">{m2(r.area)}</td></tr>)}
            <tr><td><b>Total</b></td><td className="n"><b>{m2(last.reduce((s, r) => s + r.area, 0))}</b></td></tr>
          </tbody>
        </table>
      )}

      <h3>Agregar (agrupar parcelas)</h3>
      <div className="checks">
        {parcels.map((p) => (
          <label key={p.uid} className="check">
            <input type="checkbox" checked={joinSel.includes(p.uid)} onChange={(e) => setJoinSel((s) => (e.target.checked ? [...s, p.uid] : s.filter((x) => x !== p.uid)))} /> {p.id} · {m2(totalArea(p.polygons))}
          </label>
        ))}
      </div>
      <label>Identificador de la parcela resultante<input value={joinId} onChange={(e) => setJoinId(e.target.value)} /></label>
      <button className="primary" disabled={joinSel.length < 2} onClick={join}>Agregar {joinSel.length > 1 ? `${joinSel.length} parcelas` : ''}</button>
      <p className="hint">Después, crea el GML (pestaña Crear GML): todas las parcelas resultantes salen en un GML multiparcela.</p>
      <ShiftPanel state={state} dispatch={dispatch} mode={mode} setMode={setMode} />
    </div>
  );
}
