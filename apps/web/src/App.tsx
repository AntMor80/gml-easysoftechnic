import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { MapView, BASE_LABELS, type BaseLayer, type MapMode } from './map/MapView';
import { HISTORIC_FALLBACK, OVERLAY_LABELS, loadHistoricFlights, type OverlayId } from './map/overlays';
import { initialState, reducer, uid } from './lib/state';
import { loadFile } from './lib/loadFile';
import { FilesPanel } from './panels/FilesPanel';
import { VerticesPanel } from './panels/VerticesPanel';
import { ValidationPanel } from './panels/ValidationPanel';
import { GmlPanel } from './panels/GmlPanel';
import { ExportPanel } from './panels/ExportPanel';
import { ReportsPanel } from './panels/ReportsPanel';
import { AccountPanel } from './panels/AccountPanel';
import { CatastroPanel } from './panels/CatastroPanel';
import { OperationsPanel } from './panels/OperationsPanel';
import { HelpPanel, type HelpSection } from './panels/HelpPanel';
import { ExpedientesPanel } from './panels/ExpedientesPanel';
import { AfeccionesPanel } from './panels/AfeccionesPanel';
import { SurveyPanel } from './panels/SurveyPanel';
import { IcucWizard } from './panels/IcucWizard';
import { AFECCIONES, type AfeccionLayer } from '@gml/core';
import { loadCustomWms, saveCustomWms } from './lib/afecciones';
import { AUTOSAVE_ID, parseExpediente, saveLocal, serialize } from './lib/expedientes';
import { useAccount } from './lib/account';
import { LicensePanel } from './panels/LicensePanel';
import { desktop, setDesktopModules, type DesktopLicense } from './lib/desktop';

const BASE_TABS = [
  { id: 'files', label: 'Archivos' },
  { id: 'vertices', label: 'Vértices' },
  { id: 'validate', label: 'Validar' },
  { id: 'ops', label: 'Operaciones' },
  { id: 'gml', label: 'Crear GML' },
  { id: 'export', label: 'Exportar' },
  { id: 'reports', label: 'Informes' },
  { id: 'catastro', label: 'Catastro' },
  { id: 'account', label: 'Mi cuenta' },
] as const;
type Tab = (typeof BASE_TABS)[number]['id'];
// En el escritorio la pestaña de cuenta y créditos se sustituye por la de licencia.
const TABS = BASE_TABS.map((t) => (t.id === 'account' && desktop ? { ...t, label: 'Licencia' } : t));

export function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [tab, setTab] = useState<Tab>(/cuenta|restablecer/.test(location.hash) ? 'account' : 'files');
  const account = useAccount();
  const [lic, setLic] = useState<DesktopLicense>();
  useEffect(() => {
    if (!desktop) return;
    const apply = (l: DesktopLicense) => {
      setLic(l);
      setDesktopModules(l.status === 'ok' ? l.modules : []);
    };
    void desktop.getLicense().then(apply);
    desktop.onLicenseChanged(apply);
    desktop.onShowLicense(() => setTab('account'));
    desktop.onShowHelp?.(() => setHelp('inicio'));
  }, []);
  const notify = useCallback((kind: 'info' | 'error', text: string) => dispatch({ type: 'message', kind, text }), []);
  // Avisos de cobro que lanzan los paneles (sin sesión o sin créditos): se muestran y se abre Mi cuenta.
  useEffect(() => {
    const onNotice = (e: Event) => {
      const d = (e as CustomEvent<{ kind: 'info' | 'error'; text: string; reason?: string }>).detail;
      notify(d.kind, d.text);
      if (d.reason === 'login' || d.reason === 'credits' || d.reason === 'license') setTab('account');
    };
    window.addEventListener('gml-notice', onNotice);
    return () => window.removeEventListener('gml-notice', onNotice);
  }, [notify]);
  const [base, setBase] = useState<BaseLayer>('pnoa');
  const [catastro, setCatastro] = useState(true);
  const [overlays, setOverlays] = useState<Record<OverlayId, boolean>>({ historica: false, relieve: false, curvas: false, limites: false });
  const [flights, setFlights] = useState(HISTORIC_FALLBACK);
  const [historic, setHistoric] = useState(HISTORIC_FALLBACK[0]!.name);
  const [historicOpacity, setHistoricOpacity] = useState(1);
  // Fondo «Ortofoto histórica»: activa la capa histórica opaca encima de la actual.
  const showHistoric = overlays.historica || base === 'historica';
  const mapOverlays = useMemo(() => ({ ...overlays, historica: showHistoric }), [overlays, showHistoric]);
  useEffect(() => {
    if (!showHistoric || flights !== HISTORIC_FALLBACK) return;
    void loadHistoricFlights().then((list) => {
      setFlights(list);
      if (!list.some((f) => f.name === historic)) setHistoric(list[0]!.name);
    });
  }, [showHistoric, flights, historic]);
  const [afec, setAfec] = useState<string[]>([]);
  const [customWms, setCustomWms] = useState<AfeccionLayer[]>(loadCustomWms);
  const [newWms, setNewWms] = useState({ label: '', url: '', layers: '' });
  const activeAfecciones = useMemo(() => [...AFECCIONES, ...customWms].filter((l) => afec.includes(l.id)), [afec, customWms]);
  const addCustomWms = () => {
    const url = newWms.url.trim().replace(/\?.*$/, '');
    if (!/^https:\/\//.test(url) || !newWms.layers.trim()) return notify('error', 'Indica la dirección https del servicio WMS y el nombre de la capa.');
    const l: AfeccionLayer = { id: `propia_${Date.now()}`, group: 'Capas añadidas', label: newWms.label.trim() || newWms.layers.trim(), url, layers: newWms.layers.trim(), attribution: new URL(url).hostname };
    const next = [...customWms, l];
    setCustomWms(next); saveCustomWms(next); setAfec((a) => [...a, l.id]); setNewWms({ label: '', url: '', layers: '' });
  };
  const activeOverlays = Object.values(overlays).filter(Boolean).length + (catastro ? 1 : 0) + afec.length;
  const [fitKey, setFitKey] = useState(0);
  const [clicked, setClicked] = useState<[number, number]>();
  const [help, setHelp] = useState<HelpSection | null>(null);
  const [mode, setMode] = useState<MapMode>('select');
  const [expOpen, setExpOpen] = useState(false);
  const [surveyOpen, setSurveyOpen] = useState(false);
  const [icucOpen, setIcucOpen] = useState(false);
  // Guardado automático: el expediente abierto y, siempre, la última sesión (para recuperarla).
  useEffect(() => {
    const t = setTimeout(() => {
      if (state.items.length) {
        void saveLocal(serialize(state, { id: AUTOSAVE_ID, nombre: 'Última sesión', creado: new Date().toISOString() })).catch(() => undefined);
      }
      if (state.expediente) void saveLocal(serialize(state, state.expediente)).catch(() => undefined);
    }, 1500);
    return () => clearTimeout(t);
  }, [state.items, state.epsg, state.job, state.expediente]); // eslint-disable-line react-hooks/exhaustive-deps
  const drawn = useRef(0);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !/INPUT|TEXTAREA|SELECT/.test(t.tagName)) {
        e.preventDefault();
        dispatch({ type: 'undo' });
      }
      if (e.key === 'Escape' && !/INPUT|TEXTAREA/.test(t.tagName)) setMode('select');
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const open = useCallback(
    async (files: FileList | File[]) => {
      for (const file of Array.from(files)) {
        try {
          if (/\.gmlexp$/i.test(file.name)) {
            const e = parseExpediente(await file.text());
            dispatch({ type: 'load', epsg: e.epsg, items: e.items, expediente: e.meta, job: e.job });
            dispatch({ type: 'message', kind: 'info', text: `Expediente «${e.meta.nombre}» abierto.` });
            continue;
          }
          const r = await loadFile(file, state.epsg);
          if (r.epsg && r.epsg !== state.epsg) {
            dispatch({ type: 'epsg', epsg: r.epsg });
            dispatch({ type: 'message', kind: 'info', text: `Sistema de referencia cambiado a EPSG:${r.epsg} según ${file.name}.` });
          }
          r.warnings.forEach((w) => dispatch({ type: 'message', kind: 'info', text: `${file.name}: ${w}` }));
          if (r.items.length) dispatch({ type: 'add', items: r.items });
        } catch (e) {
          dispatch({ type: 'message', kind: 'error', text: `No se ha podido leer ${file.name}: ${(e as Error).message}` });
        }
      }
      setFitKey((k) => k + 1);
    },
    [state.epsg],
  );

  useEffect(() => {
    const t = setInterval(() => dispatch({ type: 'expireMessages', before: Date.now() - 9000 }), 1000);
    return () => clearInterval(t);
  }, []);

  const selected = state.items.find((i) => i.uid === state.selected);
  const markers = useMemo(() => state.issues.flatMap((x) => x.issues.flatMap((i) => (i.point ? [i.point] : []))), [state.issues]);

  return (
    <div
      className={`app ${dragging ? 'dragging' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => { e.preventDefault(); setDragging(false); void open(e.dataTransfer.files); }}
    >
      <header>
        <div className="brand">GML <span>EasySoftechnic</span></div>
        <div className="layers">
          <select value={base} onChange={(e) => setBase(e.target.value as BaseLayer)} aria-label="Mapa base">
            {(Object.keys(BASE_LABELS) as BaseLayer[]).map((k) => (
              <option key={k} value={k}>{BASE_LABELS[k]}</option>
            ))}
          </select>
          {base === 'historica' && (
            <select value={historic} onChange={(e) => setHistoric(e.target.value)} aria-label="Vuelo histórico" title="Vuelo histórico">
              {flights.map((f) => <option key={f.name} value={f.name}>{f.title}</option>)}
            </select>
          )}
          <details className="overlay-menu">
            <summary>Capas{activeOverlays ? ` (${activeOverlays})` : ''}</summary>
            <div className="overlay-list">
              <label title="Las parcelas del Catastro aparecen al acercarse a escala de calle"><input type="checkbox" checked={catastro} onChange={(e) => setCatastro(e.target.checked)} /> Catastro (al acercar)</label>
              {(Object.keys(OVERLAY_LABELS) as OverlayId[]).map((id) => (
                <label key={id}><input type="checkbox" checked={overlays[id]} onChange={(e) => setOverlays((o) => ({ ...o, [id]: e.target.checked }))} /> {OVERLAY_LABELS[id]}</label>
              ))}
              <div className="overlay-sep">Afecciones</div>
              {[...AFECCIONES, ...customWms].map((l) => (
                <label key={l.id}><input type="checkbox" checked={afec.includes(l.id)} onChange={(e) => setAfec((a) => (e.target.checked ? [...a, l.id] : a.filter((x) => x !== l.id)))} /> {l.label}
                  {l.id.startsWith('propia_') && <button className="icon" title="Quitar esta capa" onClick={(e) => { e.preventDefault(); const next = customWms.filter((c) => c.id !== l.id); setCustomWms(next); saveCustomWms(next); setAfec((a) => a.filter((x) => x !== l.id)); }}>×</button>}
                </label>
              ))}
              <details className="add-wms">
                <summary>Añadir capa WMS (planeamiento…)</summary>
                <input placeholder="Nombre (p. ej. Planeamiento municipal)" value={newWms.label} onChange={(e) => setNewWms({ ...newWms, label: e.target.value })} />
                <input placeholder="Dirección del servicio (https://…)" value={newWms.url} onChange={(e) => setNewWms({ ...newWms, url: e.target.value })} />
                <input placeholder="Nombre de la capa (LAYERS)" value={newWms.layers} onChange={(e) => setNewWms({ ...newWms, layers: e.target.value })} />
                <button onClick={addCustomWms}>Añadir</button>
              </details>
              {overlays.historica && (
                <div className="historic">
                  <select value={historic} onChange={(e) => setHistoric(e.target.value)} aria-label="Vuelo histórico">
                    {flights.map((f) => <option key={f.name} value={f.name}>{f.title}</option>)}
                  </select>
                  <label>Transparencia <input type="range" min={0} max={1} step={0.05} value={1 - historicOpacity} onChange={(e) => setHistoricOpacity(1 - Number(e.target.value))} /></label>
                </div>
              )}
            </div>
          </details>
          <button onClick={() => setFitKey((k) => k + 1)} disabled={!state.items.length}>Ver todo</button>
        </div>
        <button className="help-btn exp-btn" onClick={() => setExpOpen(true)} title="Guardar el trabajo o abrir uno guardado">{state.expediente ? `Expediente: ${state.expediente.nombre.slice(0, 24)}` : 'Expedientes'}</button>
        <button className="help-btn2" onClick={() => setHelp(tab as HelpSection)} title="Cómo funciona cada apartado">Ayuda</button>
        <button className="credits" onClick={() => setTab('account')}>
          {desktop ? (lic?.status === 'ok' ? `Licencia: ${lic.modules.length} módulo(s)` : 'Sin licencia') : account.online === false ? 'Modo desarrollo · sin cobro' : account.me ? `${account.me.user.credits} créditos` : account.online ? 'Entrar' : '…'}
        </button>
      </header>
      <main>
        <MapView items={state.items} epsg={state.epsg} selected={state.selected} markers={markers} base={base} catastro={catastro} overlays={mapOverlays} afecciones={activeAfecciones} historic={historic} historicOpacity={base === 'historica' && !overlays.historica ? 1 : historicOpacity} fitKey={fitKey} onSelect={(uid) => dispatch({ type: 'select', uid })} onMapClick={tab === 'catastro' ? setClicked : undefined}
          mode={mode}
          onMode={setMode}
          onUndo={() => dispatch({ type: 'undo' })}
          canUndo={!!state.history?.length}
          onGeometry={(uid, polygons) => dispatch({ type: 'geometry', uid, polygons })}
          onDrawn={(polygons) => {
            drawn.current += 1;
            dispatch({ type: 'add', items: [{ uid: uid(), id: `RECINTO_${drawn.current}`, role: 'parcela', polygons, source: 'Dibujado en el mapa', visible: true }] });
            dispatch({ type: 'message', kind: 'info', text: 'Recinto dibujado. Cambia su identificador y su papel en Archivos.' });
          }}
          onLine={(line) => window.dispatchEvent(new CustomEvent('gml-line', { detail: line }))}
        />
        <aside>
          <nav>
            {TABS.map((t) => <button key={t.id} className={t.id === tab ? 'on' : ''} onClick={() => setTab(t.id)}>{t.label}</button>)}
          </nav>
          {tab === 'files' && <FilesPanel state={state} dispatch={dispatch} onOpen={() => input.current?.click()} onSurvey={() => setSurveyOpen(true)} />}
          {tab === 'vertices' && <VerticesPanel item={selected} dispatch={dispatch} />}
          {tab === 'validate' && <ValidationPanel state={state} dispatch={dispatch} />}
          {tab === 'ops' && <OperationsPanel state={state} dispatch={dispatch} setMode={setMode} mode={mode} />}
          {tab === 'gml' && <GmlPanel state={state} dispatch={dispatch} onWizard={() => setIcucOpen(true)} />}
          {tab === 'export' && <ExportPanel state={state} />}
          {tab === 'reports' && <ReportsPanel state={state} dispatch={dispatch} afecciones={activeAfecciones} />}
          {tab === 'catastro' && (
            <>
              <CatastroPanel state={state} dispatch={dispatch} clicked={clicked} onFit={() => setFitKey((k) => k + 1)} />
              <div className="panel"><AfeccionesPanel state={state} custom={customWms} active={afec} setActive={setAfec} /></div>
            </>
          )}
          {tab === 'account' && (desktop ? <LicensePanel lic={lic} notify={notify} /> : <AccountPanel account={account} notify={notify} />)}
        </aside>
      </main>
      {icucOpen && <IcucWizard state={state} dispatch={dispatch} onClose={() => setIcucOpen(false)} goTab={(t) => setTab(t)} setMode={setMode} />}
      {surveyOpen && <SurveyPanel dispatch={dispatch} onClose={() => setSurveyOpen(false)} onDone={() => setFitKey((k) => k + 1)} />}
      {expOpen && <ExpedientesPanel state={state} dispatch={dispatch} onClose={() => setExpOpen(false)} onLoaded={() => setFitKey((k) => k + 1)} />}
      {help && <HelpPanel section={help} onClose={() => setHelp(null)} />}
      {state.messages.length > 0 && (
        <div className="toasts" onClick={() => dispatch({ type: 'clearMessages' })} title="Pulsa para cerrar">
          {state.messages.map((m, i) => <div key={i} className={m.kind}>{m.text}</div>)}
        </div>
      )}
      <input ref={input} type="file" multiple hidden accept=".gml,.xml,.dxf,.txt,.csv,.geojson,.json,.gmlexp" onChange={(e) => { if (e.target.files) void open(e.target.files); e.target.value = ''; }} />
    </div>
  );
}
