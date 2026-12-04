import { useEffect, useState } from 'react';
import { autoAlign, helmertFit, transformPolygons, type HelmertInfo, type HelmertKind, type Point } from '@gml/core';
import type { Action, State } from '../lib/state';
import type { MapMode } from '../map/MapView';
import { lineTarget } from '../lib/lineTarget';

interface Props {
  state: State;
  dispatch: React.Dispatch<Action>;
  mode?: MapMode;
  setMode: (m: MapMode) => void;
}

const num = (n: number, d = 3) => (Math.abs(n) < 0.5 * 10 ** -d ? 0 : n).toFixed(d).replace('.', ',');

/**
 * Corrección del Catastro desplazado: calcula una transformación de Helmert 2D (automática
 * sobre la medición o con pares de puntos marcados en el mapa) y la aplica a la cartografía
 * catastral cargada, de forma que se pueda deshacer.
 */
export function ShiftPanel({ state, dispatch, mode, setMode }: Props) {
  const refs = state.items.filter((i) => i.role === 'referencia');
  const own = state.items.filter((i) => i.role !== 'referencia');
  const [move, setMove] = useState<string[]>([]);
  const [target, setTarget] = useState<string[]>([]);
  const [method, setMethod] = useState<'auto' | 'pares'>('auto');
  const [kind, setKind] = useState<HelmertKind>('rigida');
  const [pairs, setPairs] = useState<{ from: Point; to: Point }[]>([]);
  const [info, setInfo] = useState<HelmertInfo>();
  const picking = mode === 'line' && lineTarget.current === 'shift';

  // Por defecto: mover todo lo traído del Catastro y ajustarlo a las parcelas propias.
  useEffect(() => {
    setMove((m) => m.filter((u) => refs.some((r) => r.uid === u)).length ? m : refs.map((r) => r.uid));
    setTarget((t) => t.filter((u) => own.some((r) => r.uid === u)).length ? t : own.filter((o) => o.role === 'parcela').map((o) => o.uid));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.items.length]);

  useEffect(() => {
    const on = (e: Event) => {
      if (lineTarget.current !== 'shift') return;
      const line = (e as CustomEvent<Point[]>).detail;
      if (line.length < 2) return;
      setPairs((p) => [...p, { from: line[0]!, to: line[line.length - 1]! }]);
      setInfo(undefined);
    };
    window.addEventListener('gml-line', on);
    return () => window.removeEventListener('gml-line', on);
  }, []);

  const toggle = (list: string[], set: (v: string[]) => void, u: string) => set(list.includes(u) ? list.filter((x) => x !== u) : [...list, u]);

  const compute = () => {
    try {
      if (method === 'auto') {
        const tgt = state.items.filter((i) => target.includes(i.uid)).flatMap((i) => i.polygons);
        if (!tgt.length) throw new Error('Elige la geometría correcta a la que ajustar (tu medición).');
        // Solo se ajustan las piezas a mover que están cerca de la medición (la parcela catastral de la finca),
        // y el resultado se aplica a todo lo marcado (colindantes incluidos).
        const near = state.items.filter((i) => move.includes(i.uid) && i.polygons.length);
        if (!near.length) throw new Error('Marca la cartografía catastral que quieres corregir.');
        const cand = near.map((i) => {
          try { return { i, r: autoAlign(i.polygons, tgt, kind) }; } catch { return undefined; }
        }).filter((x): x is { i: (typeof near)[number]; r: HelmertInfo } => !!x).sort((a, b) => a.r.rms - b.r.rms);
        if (!cand.length) throw new Error('No se ha podido calcular el ajuste.');
        setInfo(cand[0]!.r);
      } else {
        if (!pairs.length) throw new Error('Marca al menos un par de puntos en el mapa.');
        setInfo(helmertFit(pairs, kind));
      }
    } catch (e) {
      dispatch({ type: 'message', kind: 'error', text: (e as Error).message });
    }
  };

  const apply = () => {
    if (!info) return;
    for (const it of state.items.filter((i) => move.includes(i.uid))) {
      dispatch({ type: 'geometry', uid: it.uid, polygons: transformPolygons(it.polygons, info.params) });
      if (!it.source.includes('(corregido)')) dispatch({ type: 'update', uid: it.uid, patch: { source: `${it.source} (corregido)` } });
    }
    dispatch({ type: 'message', kind: 'info', text: `Cartografía corregida: ${num(Math.hypot(info.dx, info.dy), 2)} m de desplazamiento. Puedes deshacerlo con Ctrl+Z (una vez por parcela).` });
    setInfo(undefined);
    setPairs([]);
  };

  if (!refs.length) {
    return (
      <>
        <h3>Corregir Catastro desplazado</h3>
        <p className="hint">Trae la parcela y sus colindantes del Catastro (pestaña Catastro). Si la cartografía catastral aparece movida respecto de tu medición o de la ortofoto, aquí podrás calcular el desplazamiento y corregirlo.</p>
      </>
    );
  }

  return (
    <>
      <h3>Corregir Catastro desplazado</h3>
      <p className="hint">Calcula el desplazamiento (y, si quieres, el giro y la escala) de la cartografía catastral y la mueve a su sitio. Útil para comparar con tu medición y para el informe de afección a colindantes.</p>
      <label>Cartografía a corregir</label>
      <div className="checks">
        {refs.map((r) => (
          <label key={r.uid} className="check"><input type="checkbox" checked={move.includes(r.uid)} onChange={() => toggle(move, setMove, r.uid)} /> {r.id}</label>
        ))}
      </div>
      <label>Método
        <select value={method} onChange={(e) => { setMethod(e.target.value as 'auto' | 'pares'); setInfo(undefined); }}>
          <option value="auto">Automático: ajustar a mi medición</option>
          <option value="pares">Pares de puntos marcados en el mapa</option>
        </select>
      </label>
      <label>Transformación
        <select value={kind} onChange={(e) => { setKind(e.target.value as HelmertKind); setInfo(undefined); }}>
          <option value="traslacion">Solo traslación</option>
          <option value="rigida">Traslación y giro</option>
          <option value="conforme">Traslación, giro y escala (Helmert)</option>
        </select>
      </label>
      {method === 'auto' && (
        <>
          <label>Geometría correcta (referencia del ajuste)</label>
          <div className="checks">
            {own.length ? own.map((r) => (
              <label key={r.uid} className="check"><input type="checkbox" checked={target.includes(r.uid)} onChange={() => toggle(target, setTarget, r.uid)} /> {r.id}</label>
            )) : <p className="bad">Carga tu medición (DXF, GML, coordenadas o levantamiento) para ajustar a ella, o usa pares de puntos.</p>}
          </div>
          <p className="hint">Se emparejan los linderos del Catastro con los de tu medición y se descartan los que no coinciden (por ejemplo, el lindero que quieres rectificar).</p>
        </>
      )}
      {method === 'pares' && (
        <>
          <p className="hint">Para cada par, pulsa primero un punto del Catastro (origen) y haz doble clic en su posición correcta (destino): una esquina de tu medición o un punto claro de la ortofoto. Los puntos se ajustan a los vértices cercanos. Con 1 par solo se traslada; con 2 o más se calcula también el giro.</p>
          <button className={picking ? 'primary' : ''} onClick={() => { if (picking) setMode('select'); else { lineTarget.current = 'shift'; setMode('line'); } }}>{picking ? 'Terminar de marcar' : 'Marcar pares en el mapa'}</button>
          {pairs.length > 0 && (
            <table className="mini">
              <thead><tr><th>Par</th><th>ΔX</th><th>ΔY</th>{info && <th>Residuo</th>}<th></th></tr></thead>
              <tbody>
                {pairs.map((p, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td><td>{num(p.to[0] - p.from[0])}</td><td>{num(p.to[1] - p.from[1])}</td>
                    {info && <td>{num(info.residuals[i] ?? 0)}</td>}
                    <td><button className="icon" title="Quitar par" onClick={() => { setPairs(pairs.filter((_, j) => j !== i)); setInfo(undefined); }}>×</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      <button onClick={compute} disabled={!move.length}>Calcular el ajuste</button>
      {info && (
        <>
          <table className="mini">
            <tbody>
              <tr><td>Desplazamiento X</td><td>{num(info.dx)} m</td></tr>
              <tr><td>Desplazamiento Y</td><td>{num(info.dy)} m</td></tr>
              <tr><td>Desplazamiento total</td><td><strong>{num(Math.hypot(info.dx, info.dy))} m</strong></td></tr>
              {info.params.kind !== 'traslacion' && <tr><td>Giro</td><td>{num(info.rotationDeg, 4)}°</td></tr>}
              {info.params.kind === 'conforme' && <tr><td>Escala</td><td>{num(info.scalePpm, 0)} ppm</td></tr>}
              <tr><td>Error medio (residuo)</td><td className={info.rms > 0.5 ? 'warn' : 'ok'}>{num(info.rms)} m</td></tr>
            </tbody>
          </table>
          {info.rms > 0.5 && <p className="hint">El error medio es alto: puede que tu medición y el Catastro difieran de forma real en algún lindero. Revisa el resultado en el mapa o usa pares de puntos.</p>}
          <button className="primary" onClick={apply}>Aplicar a la cartografía catastral</button>
        </>
      )}
    </>
  );
}
