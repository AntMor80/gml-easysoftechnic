import { useState } from 'react';
import { CATASTRO_UTM_ZONES, builtArea, isValidCadastralReference, totalArea, writeBuildingGml, writeParcelGml, type ConditionOfConstruction, type CurrentUse } from '@gml/core';
import { buildingSettings, floorsOf, makeBuildings, settingsToJob, type BuildingSettings } from '../lib/buildings';
import type { Action, State } from '../lib/state';
import { download, safeName } from '../lib/download';
import { charge } from '../lib/credits';

export const USES: { v: CurrentUse | ''; l: string }[] = [
  { v: '', l: '(sin indicar)' },
  { v: '1_residential', l: 'Residencial' },
  { v: '2_agriculture', l: 'Agricultura' },
  { v: '3_industrial', l: 'Industria' },
  { v: '4_1_office', l: 'Oficinas' },
  { v: '4_2_retail', l: 'Comercio al por menor' },
  { v: '4_3_publicServices', l: 'Servicio público' },
];

/** Volúmenes con sus plantas y datos del edificio (compartido con el asistente ICUC). */
export function BuildingForm({ state, dispatch, compact }: { state: State; dispatch: (a: Action) => void; compact?: 'plantas' | 'datos' }) {
  const bs = buildingSettings(state);
  const setBs = (patch: Partial<BuildingSettings>) => dispatch({ type: 'job', job: { ...(state.job ?? {}), ...settingsToJob({ ...bs, ...patch }) } });
  const vols = state.items.filter((i) => i.role === 'edificio');
  const setFloors = (uid: string, k: 'floorsAbove' | 'floorsBelow', v: string) => {
    const it = state.items.find((i) => i.uid === uid)!;
    dispatch({ type: 'update', uid, patch: { attrs: { ...(it.attrs ?? {}), [k]: Math.max(0, Math.min(99, Number(v) || 0)) } } });
  };
  const built = makeBuildings(state, bs).reduce((s, b) => s + builtArea(b), 0);
  return (
    <>
      {compact !== 'datos' && vols.length > 0 && (
        <>
          <table className="mini">
            <thead><tr><th>Volumen</th><th>Huella</th><th>Plantas s/r</th><th>Plantas b/r</th></tr></thead>
            <tbody>
              {vols.map((v) => (
                <tr key={v.uid}>
                  <td>{v.id}</td>
                  <td>{totalArea(v.polygons).toFixed(2).replace('.', ',')} m²</td>
                  <td><input className="floors" type="number" min={0} max={99} value={floorsOf(v).above} onChange={(e) => setFloors(v.uid, 'floorsAbove', e.target.value)} /></td>
                  <td><input className="floors" type="number" min={0} max={99} value={floorsOf(v).below} onChange={(e) => setFloors(v.uid, 'floorsBelow', e.target.value)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {vols.length > 1 && <label className="check"><input type="checkbox" checked={bs.single} onChange={(e) => setBs({ single: e.target.checked })} /> Los volúmenes forman un único edificio (con distinto número de plantas)</label>}
          <p className="hint">Superficie construida calculada: <strong>{built.toFixed(2).replace('.', ',')} m²</strong> (huella × plantas de cada volumen). Dibuja un recinto por cada zona con distinto número de plantas.</p>
        </>
      )}
      {compact !== 'plantas' && (
        <>
          <label>Estado<select value={bs.cond} onChange={(e) => setBs({ cond: e.target.value as ConditionOfConstruction })}><option value="functional">Funcional</option><option value="declined">Deficiente</option><option value="ruin">Ruina</option></select></label>
          <label>Uso dominante<select value={bs.use} onChange={(e) => setBs({ use: e.target.value as CurrentUse | '' })}>{USES.map((u) => <option key={u.v} value={u.v}>{u.l}</option>)}</select></label>
          <div className="two">
            <label>Año de construcción<input value={bs.year} placeholder="opcional" onChange={(e) => setBs({ year: e.target.value.replace(/\D/g, '').slice(0, 4) })} /></label>
            <label>Sup. construida (m²)<input value={bs.gfa} placeholder={built ? `automática: ${built.toFixed(0)}` : 'opcional'} onChange={(e) => setBs({ gfa: e.target.value.replace(/[^\d.]/g, '') })} /></label>
          </div>
          <label>Número de viviendas<input value={bs.dwellings} placeholder="opcional" onChange={(e) => setBs({ dwellings: e.target.value.replace(/\D/g, '') })} /></label>
        </>
      )}
    </>
  );
}

export function GmlPanel({ state, dispatch, onWizard }: { state: State; dispatch: (a: Action) => void; onWizard?: () => void }) {
  const [coordDec, setCoordDec] = useState(2);
  const [areaDec, setAreaDec] = useState(0);
  const bs = buildingSettings(state);
  const parcels = state.items.filter((i) => i.role === 'parcela');
  const buildings = state.items.filter((i) => i.role === 'edificio');
  const pools = state.items.filter((i) => i.role === 'piscina');
  const errors = state.issues.reduce((s, x) => s + x.issues.filter((i) => i.severity === 'error').length, 0);

  const parcelGml = async () => {
    if (!(await charge('gmlParcela'))) return;
    const xml = writeParcelGml(
      parcels.map((p) => ({ id: p.id, namespace: isValidCadastralReference(p.id) ? 'ES.SDGC.CP' : 'ES.LOCAL.CP', polygons: p.polygons })),
      { epsg: state.epsg, coordDecimals: coordDec, areaDecimals: areaDec },
    );
    download(`${safeName(parcels.length === 1 ? parcels[0]!.id : 'multiparcela')}.gml`, xml, 'application/gml+xml');
  };

  const buildingGml = async () => {
    if (!(await charge('gmlEdificio'))) return;
    const b = makeBuildings(state, bs);
    const id = b[0]?.id ?? pools[0]?.id ?? 'EDIFICIO';
    const xml = writeBuildingGml(b, pools.map((p) => ({ id: p.id, polygons: p.polygons })), { epsg: state.epsg, coordDecimals: coordDec });
    download(`${safeName(id)}_edificio.gml`, xml, 'application/gml+xml');
  };

  return (
    <div className="panel">
      <label>Sistema de referencia (huso)
        <select value={state.epsg} onChange={(e) => dispatch({ type: 'epsg', epsg: Number(e.target.value) })}>
          {CATASTRO_UTM_ZONES.map((z) => <option key={z.epsg} value={z.epsg}>{z.zone} · EPSG:{z.epsg}</option>)}
        </select>
      </label>
      <div className="two">
        <label>Decimales coordenadas<select value={coordDec} onChange={(e) => setCoordDec(Number(e.target.value))}>{[2, 3, 4].map((v) => <option key={v}>{v}</option>)}</select></label>
        <label>Decimales superficie<select value={areaDec} onChange={(e) => setAreaDec(Number(e.target.value))}>{[0, 1, 2, 3, 4].map((v) => <option key={v}>{v}</option>)}</select></label>
      </div>
      {errors > 0 && <p className="bad">La validación tiene {errors} error(es). El GML se puede generar, pero el Catastro lo rechazará.</p>}

      <h3>GML de parcela</h3>
      <p className="hint">{parcels.length ? `${parcels.length} parcela(s): ${parcels.map((p) => p.id).join(', ')}. Si el identificador es una referencia catastral se usa ES.SDGC.CP; si no, ES.LOCAL.CP.` : 'No hay recintos marcados como parcela.'}</p>
      <button className="primary" disabled={!parcels.length} onClick={parcelGml}>Crear GML de parcela</button>

      <h3>GML de edificio (ICUC)</h3>
      {onWizard && <button onClick={onWizard}>Asistente ICUC paso a paso…</button>}
      <p className="hint">{buildings.length + pools.length ? `${buildings.length} edificio(s) y ${pools.length} piscina(s).` : 'No hay recintos marcados como edificio o piscina.'}</p>
      <BuildingForm state={state} dispatch={dispatch} />
      <button className="primary" disabled={!buildings.length && !pools.length} onClick={buildingGml}>Crear GML de edificio</button>
      <p className="hint">Después, valida el archivo en la <a href="https://www.sedecatastro.gob.es/Accesos/SECAccValidacionesGraficas.aspx" target="_blank" rel="noreferrer">Sede Electrónica del Catastro</a>.</p>
    </div>
  );
}
