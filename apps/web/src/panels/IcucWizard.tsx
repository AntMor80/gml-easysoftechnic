import { useEffect, useState } from 'react';
import { builtArea, totalArea, verticesOutside, writeBuildingGml } from '@gml/core';
import type { Action, Role, State } from '../lib/state';
import type { MapMode } from '../map/MapView';
import { buildingSettings, makeBuildings } from '../lib/buildings';
import { download, safeName } from '../lib/download';
import { charge } from '../lib/credits';
import { runValidation } from './ValidationPanel';
import { BuildingForm } from './GmlPanel';

type GoTab = 'files' | 'catastro' | 'reports';

interface Props {
  state: State;
  dispatch: React.Dispatch<Action>;
  onClose: () => void;
  goTab: (t: GoTab) => void;
  setMode: (m: MapMode) => void;
}

const STEPS = ['Parcela', 'Edificaciones', 'Plantas', 'Datos del edificio', 'Comprobación', 'Generar'];

/** Asistente paso a paso para el Informe Catastral de Ubicación de las Construcciones (ICUC). */
export function IcucWizard({ state, dispatch, onClose, goTab, setMode }: Props) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const parcels = state.items.filter((i) => i.role === 'parcela');
  const catParcel = state.items.filter((i) => i.role === 'referencia' && i.source === 'Catastro · parcela actual');
  const parcelPolys = (parcels.length ? parcels : catParcel).flatMap((i) => i.polygons);
  const vols = state.items.filter((i) => i.role === 'edificio');
  const pools = state.items.filter((i) => i.role === 'piscina');
  const candidates = state.items.filter((i) => i.role !== 'referencia' || i.source !== 'Catastro · parcela actual');
  const bs = buildingSettings(state);
  const buildings = makeBuildings(state, bs);

  const checks = (() => {
    const out: { ok: boolean; text: string }[] = [];
    out.push({ ok: parcelPolys.length > 0, text: parcelPolys.length ? 'Hay parcela de referencia.' : 'Falta la parcela (tu medición o la del Catastro).' });
    out.push({ ok: vols.length + pools.length > 0, text: vols.length + pools.length ? `${vols.length} volumen(es) de edificio y ${pools.length} piscina(s).` : 'No hay ninguna edificación marcada.' });
    if (parcelPolys.length) {
      for (const v of [...vols, ...pools]) {
        const out1 = v.polygons.flatMap((p) => verticesOutside(p, parcelPolys, 0.05));
        out.push({ ok: !out1.length, text: out1.length ? `«${v.id}» tiene ${out1.length} vértice(s) fuera de la parcela.` : `«${v.id}» está dentro de la parcela.` });
      }
    }
    const errs = runValidation(state, 0.005).flatMap((x) => x.issues).filter((i) => i.severity === 'error');
    out.push({ ok: !errs.length, text: errs.length ? `La validación geométrica tiene ${errs.length} error(es): revísalos en la pestaña Validar.` : 'La validación geométrica no tiene errores.' });
    return out;
  })();

  const done = [parcelPolys.length > 0, vols.length + pools.length > 0, vols.length > 0, true, checks.every((c) => c.ok), false];

  const gml = async () => {
    if (!(await charge('gmlEdificio'))) return;
    const xml = writeBuildingGml(buildings, pools.map((p) => ({ id: p.id, polygons: p.polygons })), { epsg: state.epsg });
    download(`${safeName(buildings[0]?.id ?? pools[0]?.id ?? 'edificio')}_edificio.gml`, xml, 'application/gml+xml');
    dispatch({ type: 'message', kind: 'info', text: 'GML de edificio generado. Valídalo en la Sede Electrónica del Catastro antes de presentarlo.' });
  };

  const setRole = (uid: string, role: Role) => dispatch({ type: 'update', uid, patch: { role } });

  return (
    <div className="help-backdrop" onClick={onClose}>
      <div className="help exp wizard" role="dialog" aria-label="Asistente ICUC" onClick={(e) => e.stopPropagation()}>
        <header>
          <strong>Asistente ICUC · Informe Catastral de Ubicación de las Construcciones</strong>
          <button className="icon" onClick={onClose} aria-label="Cerrar">Cerrar ✕</button>
        </header>
        <ol className="steps">
          {STEPS.map((t, i) => (
            <li key={t} className={`${i === step ? 'on' : ''} ${done[i] ? 'done' : ''}`} onClick={() => setStep(i)}>{done[i] && i !== step ? '✓ ' : `${i + 1}. `}{t}</li>
          ))}
        </ol>
        <div className="exp-body">
          {step === 0 && (
            <>
              <p>El ICUC sitúa cada construcción dentro de su parcela catastral. Empieza por la parcela: trae la del Catastro con su referencia o carga tu medición.</p>
              <p className={parcelPolys.length ? 'ok-text' : 'bad'}>{parcelPolys.length ? `Parcela: ${(parcels.length ? parcels : catParcel).map((p) => p.id).join(', ')} · ${totalArea(parcelPolys).toFixed(2).replace('.', ',')} m²` : 'Aún no hay parcela.'}</p>
              <div className="row-buttons">
                <button onClick={() => { goTab('catastro'); onClose(); }}>Traer la parcela del Catastro</button>
                <button onClick={() => { goTab('files'); onClose(); }}>Cargar mi medición</button>
              </div>
            </>
          )}
          {step === 1 && (
            <>
              <p>Dibuja la huella de cada construcción (un recinto por cada zona con distinto número de plantas), impórtala de un DXF o de un levantamiento, y marca su papel.</p>
              <div className="row-buttons">
                <button onClick={() => { setMode('draw'); onClose(); }}>Dibujar en el mapa</button>
                <button onClick={() => { goTab('files'); onClose(); }}>Importar DXF o levantamiento</button>
              </div>
              {candidates.length > 0 && (
                <table className="mini">
                  <thead><tr><th>Recinto</th><th>Superficie</th><th>Papel</th></tr></thead>
                  <tbody>
                    {candidates.map((i) => (
                      <tr key={i.uid}>
                        <td>{i.id}</td><td>{totalArea(i.polygons).toFixed(2).replace('.', ',')} m²</td>
                        <td>
                          <select value={i.role} onChange={(e) => setRole(i.uid, e.target.value as Role)}>
                            <option value="parcela">Parcela</option><option value="edificio">Edificio (volumen)</option><option value="piscina">Piscina</option><option value="referencia">Referencia</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
          {step === 2 && (
            <>
              <p>Indica las plantas sobre rasante (s/r) y bajo rasante (b/r) de cada volumen. Las plantas bajo rasante cuentan en la superficie construida.</p>
              {vols.length ? <BuildingForm state={state} dispatch={dispatch} compact="plantas" /> : <p className="bad">No hay volúmenes de edificio: márcalos en el paso 2.</p>}
            </>
          )}
          {step === 3 && (
            <>
              <p>Datos del edificio que van en el GML. El año de construcción ayuda a acreditar la antigüedad.</p>
              <BuildingForm state={state} dispatch={dispatch} compact="datos" />
            </>
          )}
          {step === 4 && (
            <ul className="checks-list">
              {checks.map((c, i) => <li key={i} className={c.ok ? 'ok-text' : 'bad'}>{c.ok ? '✓' : '✗'} {c.text}</li>)}
            </ul>
          )}
          {step === 5 && (
            <>
              <p>{buildings.length ? `Se generará ${buildings.length} edificio(s)${buildings[0]?.parts?.length ? ` con ${buildings[0].parts.length} volúmenes` : ''}${pools.length ? ` y ${pools.length} piscina(s)` : ''}. Superficie construida: ${buildings.reduce((s, b) => s + builtArea(b), 0).toFixed(2).replace('.', ',')} m².` : pools.length ? `Se generarán ${pools.length} piscina(s).` : 'No hay nada que generar todavía.'}</p>
              {!checks.every((c) => c.ok) && <p className="bad">Hay comprobaciones pendientes (paso 5). Puedes generar el GML, pero el Catastro podría rechazarlo.</p>}
              <div className="row-buttons">
                <button className="primary" disabled={!buildings.length && !pools.length} onClick={() => void gml()}>Crear GML de edificio</button>
                <button onClick={() => { goTab('reports'); onClose(); }}>Plano e informes</button>
              </div>
              <p className="hint">Después, valida el GML en la <a href="https://www.sedecatastro.gob.es/Accesos/SECAccValidacionesGraficas.aspx" target="_blank" rel="noreferrer">Sede Electrónica del Catastro</a> y obtén allí el ICUC.</p>
            </>
          )}
          <div className="row-buttons wizard-nav">
            <button disabled={step === 0} onClick={() => setStep(step - 1)}>‹ Anterior</button>
            <button className="primary" disabled={step === STEPS.length - 1} onClick={() => setStep(step + 1)}>Siguiente ›</button>
          </div>
        </div>
      </div>
    </div>
  );
}
