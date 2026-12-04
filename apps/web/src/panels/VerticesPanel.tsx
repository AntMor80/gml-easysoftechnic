import { ElevationTool } from './ElevationTool';
import type { MapMode } from '../map/MapView';
import { useState } from 'react';
import { areaSummary, type Polygon } from '@gml/core';
import type { Action, Item } from '../lib/state';

const f2 = (n: number) => n.toFixed(2).replace('.', ',');
const parseNum = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));

/** Anillo sin el punto de cierre repetido. */
function open(r: [number, number][]): [number, number][] {
  return r.length > 1 && r[0]![0] === r[r.length - 1]![0] && r[0]![1] === r[r.length - 1]![1] ? r.slice(0, -1) : r;
}

export function VerticesPanel({ item, dispatch, epsg, mode, setMode }: { item?: Item; dispatch: React.Dispatch<Action>; epsg?: number; mode?: MapMode; setMode?: (m: MapMode) => void }) {
  const [edit, setEdit] = useState(false);
  if (!item) return <div className="panel"><p className="empty">Selecciona un recinto en el mapa o en la lista.</p></div>;
  const sum = areaSummary([{ id: item.id, polygons: item.polygons }]);

  const change = (fn: (polys: Polygon[]) => void) => {
    const polys: Polygon[] = item.polygons.map((p) => ({ exterior: open(p.exterior).map((v) => [...v] as [number, number]), interiors: p.interiors.map((r) => open(r).map((v) => [...v] as [number, number])) }));
    fn(polys);
    dispatch({ type: 'geometry', uid: item.uid, polygons: polys });
  };
  const ringOf = (polys: Polygon[], pi: number, ri: number) => (ri === 0 ? polys[pi]!.exterior : polys[pi]!.interiors[ri - 1]!);

  return (
    <div className="panel">
      <h3>{item.id}</h3>
      <table className="grid">
        <thead><tr><th>Recinto</th><th>Superficie</th><th>Perímetro</th><th>Vért.</th></tr></thead>
        <tbody>{sum.map((s) => <tr key={s.recinto}><td>{s.recinto}</td><td className="n">{f2(s.superficie)} m²</td><td className="n">{f2(s.perimetro)} m</td><td className="n">{s.vertices}</td></tr>)}</tbody>
      </table>
      <label className="check"><input type="checkbox" checked={edit} onChange={(e) => setEdit(e.target.checked)} /> Editar coordenadas (también puedes usar «Editar vértices» en el mapa)</label>
      {item.polygons.map((p, pi) =>
        [p.exterior, ...p.interiors].map((ring, ri) => {
          const r = open(ring);
          return (
            <div key={`${pi}-${ri}`}>
              {(item.polygons.length > 1 || ri > 0) && <h4>{item.polygons.length > 1 ? `Recinto ${pi + 1}` : ''}{ri > 0 ? ` · isla ${ri}` : ''}</h4>}
              <table className="grid">
                <thead><tr><th>N.º</th><th>X</th><th>Y</th><th className="n">Lado</th>{edit && <th />}</tr></thead>
                <tbody>
                  {r.map((v, i) => {
                    const nx = r[(i + 1) % r.length]!;
                    const side = Math.hypot(nx[0] - v[0], nx[1] - v[1]);
                    return (
                      <tr key={i} className={ri > 0 ? 'int' : ''}>
                        <td>{i + 1}</td>
                        {edit ? (
                          <>
                            {[0, 1].map((k) => (
                              <td key={k}>
                                <input className="coord" defaultValue={v[k]!.toFixed(3)} key={`${v[k]}`}
                                  onBlur={(e) => {
                                    const n = parseNum(e.target.value);
                                    if (Number.isFinite(n) && Math.abs(n - v[k]!) > 1e-6) change((ps) => { ringOf(ps, pi, ri)[i]![k] = n; });
                                  }}
                                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
                              </td>
                            ))}
                            <td className="n">{f2(side)}</td>
                            <td className="row-actions">
                              <button className="icon" title="Insertar un vértice en el punto medio del lado siguiente" onClick={() => change((ps) => { ringOf(ps, pi, ri).splice(i + 1, 0, [(v[0] + nx[0]) / 2, (v[1] + nx[1]) / 2]); })}>+</button>
                              <button className="icon" title="Borrar vértice" disabled={r.length <= 3} onClick={() => change((ps) => { ringOf(ps, pi, ri).splice(i, 1); })}>×</button>
                            </td>
                          </>
                        ) : (
                          <><td className="n">{f2(v[0])}</td><td className="n">{f2(v[1])}</td><td className="n">{f2(side)}</td></>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {edit && (
                <div className="two">
                  <button onClick={() => change((ps) => { ringOf(ps, pi, ri).reverse(); })}>Invertir sentido</button>
                  <button onClick={() => change((ps) => { const rr = ringOf(ps, pi, ri); rr.push(...rr.splice(0, 1)); })}>Empezar en el vértice 2</button>
                </div>
              )}
            </div>
          );
        }),
      )}
      {edit && <p className="hint">Cada cambio se puede deshacer con «Deshacer» en el mapa o Ctrl+Z.</p>}
      {epsg && <ElevationTool item={item} epsg={epsg} mode={mode} setMode={setMode} />}
    </div>
  );
}
