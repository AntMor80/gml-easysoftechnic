import { useEffect, useRef, useState } from 'react';
import { uid, type Action, type State } from '../lib/state';
import { AUTOSAVE_ID, deleteLocal, getLocal, listLocal, parseExpediente, saveLocal, serialize, type ExpedienteFile, type ExpedienteSummary } from '../lib/expedientes';
import { download, safeName } from '../lib/download';

const fecha = (iso: string) => new Date(iso).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' });

/** Ventana de expedientes: guardar el trabajo actual, abrir uno guardado o desde archivo. */
export function ExpedientesPanel({ state, dispatch, onClose, onLoaded }: { state: State; dispatch: React.Dispatch<Action>; onClose: () => void; onLoaded: () => void }) {
  const cur = state.expediente;
  const [nombre, setNombre] = useState(cur?.nombre ?? state.job?.referencia ?? state.items.find((i) => i.role === 'parcela')?.id ?? '');
  const [cliente, setCliente] = useState(cur?.cliente ?? state.job?.cliente ?? '');
  const [notas, setNotas] = useState(cur?.notas ?? '');
  const [list, setList] = useState<ExpedienteSummary[]>();
  const [err, setErr] = useState('');
  const file = useRef<HTMLInputElement>(null);

  const refresh = () => listLocal().then(setList).catch((e: Error) => { setList([]); setErr(e.message); });
  useEffect(() => { void refresh(); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const meta = (asNew = false) => ({ id: !asNew && cur ? cur.id : uid(), nombre: nombre.trim() || 'Expediente sin nombre', cliente: cliente.trim() || undefined, notas: notas.trim() || undefined, creado: (!asNew && cur?.creado) || new Date().toISOString() });

  const save = async (asNew = false) => {
    try {
      const m = meta(asNew);
      await saveLocal(serialize(state, m));
      dispatch({ type: 'expediente', expediente: m });
      dispatch({ type: 'job', job: { ...(state.job ?? {}), cliente: m.cliente ?? state.job?.cliente ?? '' } });
      dispatch({ type: 'message', kind: 'info', text: `Expediente «${m.nombre}» guardado en este equipo. Los cambios se guardarán solos mientras lo tengas abierto.` });
      void refresh();
    } catch (e) { setErr((e as Error).message); }
  };

  const toFile = () => {
    const m = meta();
    dispatch({ type: 'expediente', expediente: m });
    download(`${safeName(m.nombre)}.gmlexp`, JSON.stringify(serialize(state, m)), 'application/json');
  };

  const load = (e: ExpedienteFile) => {
    const meta = e.meta.id === AUTOSAVE_ID ? undefined : e.meta;
    dispatch({ type: 'load', epsg: e.epsg, items: e.items, expediente: meta, job: e.job });
    dispatch({ type: 'message', kind: 'info', text: meta ? `Expediente «${meta.nombre}» abierto (${e.items.length} recinto(s)).` : `Sesión recuperada (${e.items.length} recinto(s)).` });
    onLoaded();
    onClose();
  };

  // Sin diálogos del navegador: se pide confirmación con un segundo clic.
  const [armed, setArmed] = useState('');

  const openLocal = async (id: string) => {
    try { const e = await getLocal(id); if (e) load(e); } catch (er) { setErr((er as Error).message); }
  };
  const remove = async (id: string) => {
    if (armed !== id) { setArmed(id); return; }
    setArmed('');
    try { await deleteLocal(id); if (cur?.id === id) dispatch({ type: 'expediente', expediente: undefined }); void refresh(); } catch (er) { setErr((er as Error).message); }
  };
  const openFile = async (f: File) => {
    try { load(parseExpediente(await f.text())); } catch (er) { setErr((er as Error).message); }
  };
  const nuevo = () => {
    if (armed !== '__nuevo') { setArmed('__nuevo'); return; }
    dispatch({ type: 'load', epsg: state.epsg, items: [] });
    onClose();
  };

  const saved = (list ?? []).filter((e) => e.id !== AUTOSAVE_ID);
  const last = (list ?? []).find((e) => e.id === AUTOSAVE_ID);

  return (
    <div className="help-backdrop" onClick={onClose}>
      <div className="help exp" role="dialog" aria-label="Expedientes" onClick={(e) => e.stopPropagation()}>
        <header>
          <strong>Expedientes</strong>
          <button className="icon" onClick={onClose} aria-label="Cerrar">Cerrar ✕</button>
        </header>
        <div className="exp-body">
          <section>
            <h3>{cur ? `Expediente abierto: ${cur.nombre}` : 'Guardar el trabajo actual'}</h3>
            <p className="hint">Se guardan los recintos (con sus cambios), el sistema de referencia y los datos del trabajo para los informes. Quedan en este equipo; para llevarlos a otro ordenador o hacer copia de seguridad, guárdalos como archivo.</p>
            <input placeholder="Nombre del expediente (p. ej. referencia o dirección)" value={nombre} onChange={(e) => setNombre(e.target.value)} />
            <input placeholder="Cliente" value={cliente} onChange={(e) => setCliente(e.target.value)} />
            <textarea placeholder="Notas del expediente" rows={3} value={notas} onChange={(e) => setNotas(e.target.value)} />
            <div className="row-buttons">
              <button className="primary" disabled={!state.items.length} onClick={() => void save()}>{cur ? 'Guardar cambios' : 'Guardar en este equipo'}</button>
              {cur && <button disabled={!state.items.length} onClick={() => void save(true)}>Guardar como nuevo</button>}
              <button disabled={!state.items.length} onClick={toFile}>Guardar como archivo (.gmlexp)</button>
            </div>
            <div className="row-buttons">
              <button onClick={() => file.current?.click()}>Abrir archivo de expediente…</button>
              <button onClick={nuevo} className={armed === '__nuevo' ? 'danger' : ''}>{armed === '__nuevo' ? 'Pulsa otra vez para vaciar' : 'Nuevo expediente (vaciar)'}</button>
            </div>
            {err && <p className="bad">{err}</p>}
          </section>
          <section>
            <h3>Guardados en este equipo</h3>
            {last && last.recintos > 0 && (
              <p className="hint">Última sesión: {fecha(last.guardado)} · {last.recintos} recinto(s). <button className="link" onClick={() => void openLocal(AUTOSAVE_ID)}>Recuperar</button></p>
            )}
            {list === undefined ? <p className="hint">Cargando…</p> : saved.length === 0 ? <p className="hint">Aún no hay expedientes guardados.</p> : (
              <table className="mini">
                <thead><tr><th>Expediente</th><th>Cliente</th><th>Guardado</th><th>Recintos</th><th></th></tr></thead>
                <tbody>
                  {saved.map((e) => (
                    <tr key={e.id} className={cur?.id === e.id ? 'sel' : ''}>
                      <td><strong>{e.nombre}</strong></td><td>{e.cliente ?? ''}</td><td>{fecha(e.guardado)}</td><td>{e.recintos}</td>
                      <td className="nowrap">
                        <button onClick={() => void openLocal(e.id)}>Abrir</button>{' '}
                        <button className={armed === e.id ? 'danger' : ''} onClick={() => void remove(e.id)}>{armed === e.id ? '¿Borrar?' : 'Borrar'}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {state.items.length > 0 && <p className="hint">Al abrir otro expediente se sustituye el trabajo actual. Guárdalo antes si lo necesitas.</p>}
          </section>
        </div>
        <input ref={file} type="file" hidden accept=".gmlexp,.json" onChange={(e) => { const f = e.target.files?.[0]; if (f) void openFile(f); e.target.value = ''; }} />
      </div>
    </div>
  );
}
