import { useEffect, useMemo, useRef, useState } from 'react';
import { guessRole, parseSurvey, surveyCodes, surveyToPolygons, totalArea, type SurveyOrder, type SurveyPoint, type SurveyRole } from '@gml/core';
import { uid, type Action, type Item } from '../lib/state';

const ROLE_LABEL: Record<SurveyRole, string> = { parcela: 'Parcela (lindero)', edificio: 'Edificio', piscina: 'Piscina / otra construcción', ignorar: 'No usar' };

/** Importar un levantamiento de estación total o GNSS: cada código forma un recinto. */
export function SurveyPanel({ dispatch, onClose, onDone }: { dispatch: React.Dispatch<Action>; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [order, setOrder] = useState<SurveyOrder>('auto');
  const [roles, setRoles] = useState<Record<string, SurveyRole>>({});
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const points: SurveyPoint[] = useMemo(() => { try { return text ? parseSurvey(text, order) : []; } catch { return []; } }, [text, order]);
  const codes = useMemo(() => surveyCodes(points), [points]);
  useEffect(() => { setRoles(Object.fromEntries(codes.map((c) => [c.code, guessRole(c.code)]))); }, [codes]);
  const result = useMemo(() => surveyToPolygons(points, roles), [points, roles]);

  const importar = () => {
    const base = name.replace(/\.[^.]+$/, '') || 'levantamiento';
    const items: Item[] = result.map((r) => ({ uid: uid(), id: r.code ? `${base}_${r.code}` : base, role: r.role, polygons: r.polygons, source: `${name || 'Levantamiento'} · código ${r.code || '(sin código)'}`, visible: true }));
    if (!items.length) return;
    dispatch({ type: 'add', items });
    dispatch({ type: 'message', kind: 'info', text: `Levantamiento importado: ${items.length} recinto(s) de ${points.length} puntos. Revisa el orden de los vértices en el mapa: los puntos se unen en el orden del fichero.` });
    onDone();
    onClose();
  };

  return (
    <div className="help-backdrop" onClick={onClose}>
      <div className="help exp" role="dialog" aria-label="Importar levantamiento" onClick={(e) => e.stopPropagation()}>
        <header>
          <strong>Importar levantamiento (estación total / GNSS)</strong>
          <button className="icon" onClick={onClose} aria-label="Cerrar">Cerrar ✕</button>
        </header>
        <div className="exp-body">
          <p className="hint">Admite ficheros de puntos TXT o CSV (número de punto, X, Y, cota y código, en cualquier orden habitual: PENZD o PNEZD) y Leica GSI. Los puntos con el mismo código forman un recinto, unidos en el orden en que se tomaron. Usa un código distinto para cada recinto (por ejemplo LIN1, LIN2, EDI1).</p>
          <div className="row-buttons">
            <button className="primary" onClick={() => file.current?.click()}>{name ? `Cambiar archivo (${name})` : 'Elegir archivo de puntos…'}</button>
            <select value={order} onChange={(e) => setOrder(e.target.value as SurveyOrder)} title="Orden de las columnas">
              <option value="auto">Orden de columnas: automático</option>
              <option value="PENZD">Punto, X (Este), Y (Norte), Z, código</option>
              <option value="PNEZD">Punto, Y (Norte), X (Este), Z, código</option>
            </select>
          </div>
          {!name && <textarea rows={4} placeholder="…o pega aquí los puntos" value={text} onChange={(e) => setText(e.target.value)} />}
          {text && !points.length && <p className="bad">No se ha reconocido ningún punto. Comprueba que el archivo tiene número de punto, X e Y.</p>}
          {points.length > 0 && (
            <>
              <p className="hint">{points.length} puntos leídos. Primer punto: {points[0]!.id} · X {points[0]!.x.toFixed(3)} · Y {points[0]!.y.toFixed(3)}{points[0]!.z !== undefined ? ` · Z ${points[0]!.z.toFixed(3)}` : ''}</p>
              <table className="mini">
                <thead><tr><th>Código</th><th>Puntos</th><th>Usar como</th><th>Superficie</th></tr></thead>
                <tbody>
                  {codes.map((c) => {
                    const r = result.find((x) => x.code === c.code);
                    return (
                      <tr key={c.code}>
                        <td><strong>{c.code || '(sin código)'}</strong></td><td>{c.count}</td>
                        <td>
                          <select value={roles[c.code] ?? 'ignorar'} onChange={(e) => setRoles({ ...roles, [c.code]: e.target.value as SurveyRole })}>
                            {(Object.keys(ROLE_LABEL) as SurveyRole[]).map((k) => <option key={k} value={k} disabled={k !== 'ignorar' && c.count < 3}>{ROLE_LABEL[k]}</option>)}
                          </select>
                        </td>
                        <td>{r ? `${totalArea(r.polygons).toFixed(2).replace('.', ',')} m²` : c.count < 3 ? 'puntos sueltos' : ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <button className="primary" disabled={!result.length} onClick={importar}>Importar {result.length} recinto(s)</button>
            </>
          )}
        </div>
        <input ref={file} type="file" hidden accept=".txt,.csv,.gsi,.xyz,.pnt,.dat" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setName(f.name); setText(await f.text()); } e.target.value = ''; }} />
      </div>
    </div>
  );
}
