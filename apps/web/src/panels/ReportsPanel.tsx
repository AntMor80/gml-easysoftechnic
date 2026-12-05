import { useEffect, useMemo, useState } from 'react';
import { zipSync, strToU8 } from 'fflate';
import {
  coordinateReportDefinition, coordinateReportDocx, docxToBuffer, graphicRepresentationDefinition, isValidCadastralReference,
  surfaceCertificateDefinition, validationReportDefinition, writeBuildingGml, writeParcelGml, coordinatesWorkbook, vertexTable,
  vertexTableCsv, toKml, type ReportData, affectionReportDefinition, neighbourEffects, sheetLayout, planSheetDefinition, backgroundPixels,
  STANDARD_SCALES, describeBoundaries, linderosText, type PlanLayer, type Paper, type Orientation, type AfeccionLayer, wmsMapUrl,
} from '@gml/core';
import { catastroImage, pnoaImage, wmsFetch } from '../lib/mapImages';
import { buildingSettings, makeBuildings } from '../lib/buildings';
import { AgeReport } from './AgeReport';
import type { Action, State } from '../lib/state';
import { download, safeName } from '../lib/download';
import { pdfBlob } from '../lib/pdf';
import { charge } from '../lib/credits';
import { runValidation } from './ValidationPanel';

export const KEY = 'gml-easysoftechnic:autor';
export const LOGO_KEY = 'gml-easysoftechnic:logo';

interface Form {
  nombre: string; titulacion: string; colegio: string; numeroColegiado: string; email: string; telefono: string;
  cliente: string; referencia: string; municipio: string; provincia: string; actuacion: string; lugar: string;
  superficieRegistral: string; fincaRegistral: string; registro: string; observaciones: string;
}

const empty: Form = { nombre: '', titulacion: 'Arquitecto', colegio: '', numeroColegiado: '', email: '', telefono: '', cliente: '', referencia: '', municipio: '', provincia: '', actuacion: '', lugar: '', superficieRegistral: '', fincaRegistral: '', registro: '', observaciones: '' };

export function loadAuthor(): Partial<Form> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Form>; } catch { return {}; }
}

const AUTHOR_KEYS = ['nombre', 'titulacion', 'colegio', 'numeroColegiado', 'email', 'telefono'] as const;

export function ReportsPanel({ state, dispatch, afecciones = [] }: { state: State; dispatch?: React.Dispatch<Action>; afecciones?: AfeccionLayer[] }) {
  const [f, setF] = useState<Form>({ ...empty, ...loadAuthor(), ...(state.job as Partial<Form> | undefined) });
  // Los datos del trabajo (no los del técnico) viajan con el expediente.
  useEffect(() => {
    const job = Object.fromEntries(Object.entries(f).filter(([k, v]) => !(AUTHOR_KEYS as readonly string[]).includes(k) && v)) as Record<string, string>;
    if (JSON.stringify(job) !== JSON.stringify(state.job ?? {})) dispatch?.({ type: 'job', job });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f]);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    try {
      const { nombre, titulacion, colegio, numeroColegiado, email, telefono } = f;
      localStorage.setItem(KEY, JSON.stringify({ nombre, titulacion, colegio, numeroColegiado, email, telefono }));
    } catch { /* sin almacenamiento local */ }
  }, [f]);
  const [logo, setLogo] = useState<string>(() => { try { return localStorage.getItem(LOGO_KEY) ?? ''; } catch { return ''; } });
  const pickLogo = (file: File) => {
    if (!/^image\/(png|jpeg)$/.test(file.type)) return alert2('El logo debe ser una imagen PNG o JPG.');
    if (file.size > 400_000) return alert2('El logo ocupa demasiado (máximo 400 KB).');
    const r = new FileReader();
    r.onload = () => { const v = String(r.result); setLogo(v); try { localStorage.setItem(LOGO_KEY, v); } catch { /* sin espacio */ } };
    r.readAsDataURL(file);
  };
  const [note, setNote] = useState('');
  const alert2 = (t: string) => setNote(t);
  const [sheet, setSheet] = useState<{ paper: Paper; orientation: Orientation; scale: string; fondo: 'orto' | 'catastro' | 'ambos' | 'ninguno'; titulo: string; numero: string }>({ paper: 'A4', orientation: 'landscape', scale: 'auto', fondo: 'ambos', titulo: 'Representación gráfica de la parcela', numero: '1' });
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const own = state.items.filter((i) => i.role !== 'referencia' && i.visible);
  const allRefs = state.items.filter((i) => i.role === 'referencia');
  // Si solo hay parcelas traídas del Catastro, los informes se hacen sobre la parcela catastral
  // (la seleccionada, o la "parcela actual" cargada en la pestaña Catastro).
  const sel = allRefs.find((i) => i.uid === state.selected);
  const catParcel = allRefs.filter((i) => i.source === 'Catastro · parcela actual');
  const fallback = own.length ? [] : sel ? [sel] : catParcel.length ? catParcel : allRefs.slice(0, 1);
  const main = own.length ? own : fallback;
  const refs = own.length ? allRefs : allRefs.filter((i) => !fallback.includes(i));

  const data = (): ReportData => {
    const issues = runValidation(state, 0.005).flatMap((x) => x.issues);
    return {
      autor: { nombre: f.nombre || 'Técnico', titulacion: f.titulacion, colegio: f.colegio, numeroColegiado: f.numeroColegiado, email: f.email, telefono: f.telefono },
      cliente: f.cliente ? { nombre: f.cliente } : undefined,
      referencia: f.referencia || main[0]?.id || 'Sin referencia',
      municipio: f.municipio || undefined, provincia: f.provincia || undefined, actuacion: f.actuacion || undefined, lugar: f.lugar || undefined,
      epsg: state.epsg,
      recintos: main.map((i) => ({ id: i.id, polygons: i.polygons })),
      referenciaCatastral: refs.length ? refs.map((i) => ({ id: i.id, polygons: i.polygons })) : undefined,
      issues,
      observaciones: f.observaciones || undefined,
      logo: logo || undefined,
    };
  };

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try { await fn(); } finally { setBusy(''); }
  };
  const base = safeName(f.referencia || main[0]?.id || 'informe');
  const extra = { superficieRegistral: f.superficieRegistral ? Number(f.superficieRegistral.replace(',', '.')) : undefined };

  // Afección a colindantes: la parcela catastral de la finca es la "parcela actual" traída del
  // Catastro o, si no, la referencia que más se solapa con lo medido; el resto son colindantes.
  const medidaItems = own.filter((i) => i.role === 'parcela');
  const affection = useMemo(() => {
    if (!medidaItems.length || !allRefs.length) return undefined;
    const medida = medidaItems.flatMap((i) => i.polygons);
    let cat = allRefs.filter((i) => i.source === 'Catastro · parcela actual');
    if (!cat.length) {
      // Superficie común = superficie catastral − la que deja de ocuparse.
      const overlap = (polys: typeof medida) => { try { const r = neighbourEffects(medida, polys, []); return r.catastral - r.perdida; } catch { return 0; } };
      const best = allRefs.map((r) => ({ r, o: overlap(r.polygons) })).sort((x, y) => y.o - x.o)[0];
      if (!best || best.o <= 0) return undefined;
      cat = [best.r];
    }
    const neigh = allRefs.filter((r) => !cat.includes(r));
    try {
      const catastralPolys = cat.flatMap((i) => i.polygons);
      return { cat, neigh, catastralPolys, result: neighbourEffects(medida, catastralPolys, neigh.map((n) => ({ refcat: n.id, polygons: n.polygons }))) };
    } catch { return undefined; }
  }, [state.items]); // eslint-disable-line react-hooks/exhaustive-deps

  // Linderos: de la primera parcela propia (o la catastral) frente a los colindantes cargados.
  const linderos = useMemo(() => {
    const finca = (own.filter((i) => i.role === 'parcela')[0] ?? main[0]);
    if (!finca?.polygons[0]) return undefined;
    const neigh = allRefs.filter((r) => r.uid !== finca.uid && r.source !== 'Catastro · parcela actual').map((r) => ({ id: r.id, polygons: r.polygons }));
    try { return { finca, list: describeBoundaries(finca.polygons[0], neigh) }; } catch { return undefined; }
  }, [state.items]); // eslint-disable-line react-hooks/exhaustive-deps
  const linderosRows = linderos?.list.map((l) => ({ lindero: l.rumbo, referencia: l.colindante ?? 'Vía pública u otra parcela no identificada', longitud: `${l.longitud.toFixed(2).replace('.', ',')} m (vért. ${l.desde}-${l.hasta})` }));

  const reports = [
    { label: 'Informe de coordenadas (PDF)', go: async () => download(`${base}_informe_coordenadas.pdf`, await pdfBlob(coordinateReportDefinition(data()))) },
    { label: 'Informe de coordenadas (Word)', go: async () => download(`${base}_informe_coordenadas.docx`, await docxToBuffer(coordinateReportDocx(data())), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') },
    { label: 'Informe de validación (PDF)', go: async () => download(`${base}_validacion.pdf`, await pdfBlob(validationReportDefinition({ ...data(), archivos: [...new Set(state.items.map((i) => i.source))] }))) },
    { label: 'Certificado de superficies (PDF)', go: async () => download(`${base}_certificado_superficies.pdf`, await pdfBlob(surfaceCertificateDefinition({ ...data(), ...extra }))) },
    { label: 'Representación gráfica para notaría y registro (PDF)', go: async () => download(`${base}_representacion_grafica.pdf`, await pdfBlob(graphicRepresentationDefinition({ ...data(), fincaRegistral: f.fincaRegistral || undefined, registro: f.registro || undefined, colindantes: linderosRows }))) },
  ];

  const affectionPdf = async () => {
    if (!affection) return;
    const d = data();
    download(`${base}_afeccion_colindantes.pdf`, await pdfBlob(affectionReportDefinition({
      ...d,
      referencia: f.referencia || affection.cat[0]!.id,
      recintos: medidaItems.map((i) => ({ id: i.id, polygons: i.polygons })),
      afeccion: affection.result,
      catastralPolys: affection.catastralPolys,
      colindantesPolys: affection.neigh.map((n) => n.polygons),
    })));
  };

  const planItems = state.items.filter((i) => i.visible);
  const planPoints = (own.length ? own : main).flatMap((i) => i.polygons.flatMap((p) => p.exterior));
  const layout = (() => {
    try { return planPoints.length ? sheetLayout(planPoints, sheet.paper, sheet.orientation, sheet.scale === 'auto' ? undefined : Number(sheet.scale)) : undefined; } catch { return undefined; }
  })();
  const planPdf = async () => {
    if (!layout) return;
    const [width, height] = backgroundPixels(layout);
    const req = { bbox: layout.extent, epsg: state.epsg, width, height };
    const backgrounds: string[] = [];
    const fallos: string[] = [];
    if (sheet.fondo === 'orto' || sheet.fondo === 'ambos') {
      try { backgrounds.push(await pnoaImage(req)); } catch { fallos.push('la ortofoto del IGN'); }
    }
    if (sheet.fondo === 'catastro' || sheet.fondo === 'ambos') {
      try { backgrounds.push(await catastroImage(req)); } catch { fallos.push('la cartografía del Catastro'); }
    }
    for (const a of afecciones) {
      try { backgrounds.push(await wmsFetch(wmsMapUrl(a, layout.extent, state.epsg, width, height), true)); } catch { fallos.push(`la capa «${a.label}»`); }
    }
    const roleStyle = { parcela: ['#1f4e8c', 'rgba(31,78,140,0.10)'], edificio: ['#8e1b1b', 'rgba(142,27,27,0.25)'], piscina: ['#00838f', 'rgba(0,131,143,0.3)'] } as const;
    const layers: PlanLayer[] = [
      ...planItems.filter((i) => i.role === 'referencia').map((i) => ({ polygons: i.polygons, stroke: '#e67e22', label: i.id })),
      ...planItems.filter((i) => i.role !== 'referencia').map((i) => {
        const [stroke, fill] = roleStyle[i.role as keyof typeof roleStyle];
        return { polygons: i.polygons, stroke, fill: backgrounds.length && i.role === 'parcela' ? undefined : fill, numberVertices: i.role === 'parcela', label: i.role === 'parcela' && own.filter((o) => o.role === 'parcela').length > 1 ? i.id : undefined };
      }),
    ];
    const roles = new Set(planItems.map((i) => i.role));
    const leyenda = [
      ...(roles.has('parcela') ? [{ color: '#1f4e8c', texto: 'Parcela (vértices numerados)' }] : []),
      ...(roles.has('edificio') ? [{ color: '#8e1b1b', texto: 'Edificación' }] : []),
      ...(roles.has('piscina') ? [{ color: '#00838f', texto: 'Piscina / otras construcciones' }] : []),
      ...(roles.has('referencia') ? [{ color: '#e67e22', texto: 'Catastro / referencia' }] : []),
      ...(afecciones.length ? [{ color: '#7f8c8d', texto: `Afecciones: ${afecciones.map((a) => a.label).join(', ')}` }] : []),
    ];
    const fuentes = [backgrounds.length && (sheet.fondo === 'orto' || sheet.fondo === 'ambos') && !fallos.includes('la ortofoto del IGN') ? 'Ortofoto PNOA © IGN' : '', (sheet.fondo === 'catastro' || sheet.fondo === 'ambos') && !fallos.includes('la cartografía del Catastro') ? 'Cartografía © Dirección General del Catastro' : '', ...[...new Set(afecciones.map((a) => a.attribution))]].filter(Boolean).join(' · ');
    download(`${base}_plano_${sheet.paper}_1-${layout.scale}.pdf`, await pdfBlob(planSheetDefinition({
      layout, layers, backgrounds, leyenda, fuentes,
      titulo: sheet.titulo || 'Plano', numero: sheet.numero || undefined,
      referencia: f.referencia || main[0]?.id,
      situacion: [f.municipio, f.provincia].filter(Boolean).join(' (') + (f.provincia && f.municipio ? ')' : '') || undefined,
      cliente: f.cliente || undefined,
      autor: { nombre: f.nombre || 'Técnico', titulacion: f.titulacion, colegio: f.colegio, numeroColegiado: f.numeroColegiado },
      logo: logo || undefined, epsg: state.epsg, fecha: undefined,
    })));
    setNote(fallos.length ? `Plano generado sin ${fallos.join(' ni ')} de fondo: el servicio no ha respondido${location.protocol === 'file:' ? ' (desde un archivo abierto en el ordenador el Catastro no permite pedir imágenes; funciona en la web y en la aplicación de escritorio)' : ''}.` : '');
  };

  const paquete = async () => {
    if (!(await charge('paqueteDxf'))) return;
    const d = data();
    const E = state.epsg;
    const parcels = own.length ? state.items.filter((i) => i.role === 'parcela') : main;
    const builds = state.items.filter((i) => i.role === 'edificio');
    const pools = state.items.filter((i) => i.role === 'piscina');
    const files: Record<string, Uint8Array> = {};
    if (parcels.length) files[`${base}_parcela.gml`] = strToU8(writeParcelGml(parcels.map((p) => ({ id: p.id, namespace: isValidCadastralReference(p.id) ? 'ES.SDGC.CP' : 'ES.LOCAL.CP', polygons: p.polygons })), { epsg: E }));
    if (builds.length || pools.length) files[`${base}_edificio.gml`] = strToU8(writeBuildingGml(makeBuildings(state, buildingSettings(state)), pools.map((p) => ({ id: p.id, polygons: p.polygons })), { epsg: E }));
    files['coordenadas.csv'] = strToU8(vertexTableCsv(vertexTable(d.recintos), { epsg: E }));
    files['coordenadas.xlsx'] = coordinatesWorkbook(d.recintos, E);
    files['recintos.kml'] = strToU8(toKml(d.recintos, E));
    const pdf = async (def: Parameters<typeof pdfBlob>[0]) => new Uint8Array(await (await pdfBlob(def)).arrayBuffer());
    files['informe_coordenadas.pdf'] = await pdf(coordinateReportDefinition(d));
    files['informe_coordenadas.docx'] = await docxToBuffer(coordinateReportDocx(d));
    files['informe_validacion.pdf'] = await pdf(validationReportDefinition(d));
    files['certificado_superficies.pdf'] = await pdf(surfaceCertificateDefinition({ ...d, ...extra }));
    files['representacion_grafica.pdf'] = await pdf(graphicRepresentationDefinition({ ...d, fincaRegistral: f.fincaRegistral || undefined, registro: f.registro || undefined }));
    download(`${base}_paquete_catastro.zip`, zipSync(files), 'application/zip');
  };

  return (
    <div className="panel">
      <h3>Técnico</h3>
      <p className="hint">Se recuerdan en este navegador para los próximos informes.</p>
      <input placeholder="Nombre y apellidos" value={f.nombre} onChange={set('nombre')} />
      <div className="two"><input placeholder="Titulación" value={f.titulacion} onChange={set('titulacion')} /><input placeholder="N.º colegiado" value={f.numeroColegiado} onChange={set('numeroColegiado')} /></div>
      <input placeholder="Colegio profesional" value={f.colegio} onChange={set('colegio')} />
      <div className="two"><input placeholder="Email" value={f.email} onChange={set('email')} /><input placeholder="Teléfono" value={f.telefono} onChange={set('telefono')} /></div>
      <div className="logo-row">
        {logo ? <img src={logo} alt="Logo" /> : <span className="hint">Sin logo</span>}
        <label className="file-btn">{logo ? 'Cambiar logo' : 'Añadir logo (PNG/JPG)'}<input type="file" hidden accept="image/png,image/jpeg" onChange={(e) => { const fl = e.target.files?.[0]; if (fl) pickLogo(fl); e.target.value = ''; }} /></label>
        {logo && <button className="icon" onClick={() => { setLogo(''); try { localStorage.removeItem(LOGO_KEY); } catch { /* */ } }}>Quitar</button>}
      </div>
      <h3>Trabajo</h3>
      <input placeholder="Cliente" value={f.cliente} onChange={set('cliente')} />
      <input placeholder="Referencia catastral" value={f.referencia} onChange={set('referencia')} />
      <div className="two"><input placeholder="Municipio" value={f.municipio} onChange={set('municipio')} /><input placeholder="Provincia" value={f.provincia} onChange={set('provincia')} /></div>
      <div className="two"><input placeholder="Actuación (segregación…)" value={f.actuacion} onChange={set('actuacion')} /><input placeholder="Lugar de firma" value={f.lugar} onChange={set('lugar')} /></div>
      <div className="two"><input placeholder="Sup. registral (m²)" value={f.superficieRegistral} onChange={set('superficieRegistral')} /><input placeholder="Finca registral" value={f.fincaRegistral} onChange={set('fincaRegistral')} /></div>
      <input placeholder="Registro de la Propiedad" value={f.registro} onChange={set('registro')} />
      <textarea placeholder="Observaciones" value={f.observaciones} onChange={set('observaciones')} rows={2} />
      <h3>Documentos</h3>
      {!state.items.length && <p className="bad">Primero carga un archivo (pestaña Archivos) o trae la parcela del Catastro (pestaña Catastro). Los datos de arriba son opcionales.</p>}
      {fallback.length > 0 && <p className="hint">No hay recintos propios: los informes se harán sobre la parcela del Catastro <strong>{fallback.map((i) => i.id).join(', ')}</strong>. Para documentar tu medición, carga tu archivo (DXF, GML, coordenadas) o cambia el papel de un recinto en Archivos.</p>}
      {own.length > 0 && refs.length === 0 && <p className="hint">Consejo: trae la parcela del Catastro (pestaña Catastro) para que los informes comparen tu medición con la catastral.</p>}
      {reports.map((r) => (
        <button key={r.label} disabled={!main.length || !!busy} onClick={() => run(r.label, async () => { if (await charge('informe')) await r.go(); })}>{busy === r.label ? 'Generando…' : r.label}</button>
      ))}
      <h3>Plano a escala (PDF)</h3>
      <p className="hint">Plano con ortofoto y Catastro de fondo, cuadrícula UTM, norte, escala gráfica y cajetín con tu logo y tus datos.</p>
      <input placeholder="Título del plano" value={sheet.titulo} onChange={(e) => setSheet({ ...sheet, titulo: e.target.value })} />
      <div className="two">
        <select value={sheet.paper} onChange={(e) => setSheet({ ...sheet, paper: e.target.value as Paper })}><option value="A4">A4</option><option value="A3">A3</option></select>
        <select value={sheet.orientation} onChange={(e) => setSheet({ ...sheet, orientation: e.target.value as Orientation })}><option value="landscape">Horizontal</option><option value="portrait">Vertical</option></select>
      </div>
      <div className="two">
        <select value={sheet.scale} onChange={(e) => setSheet({ ...sheet, scale: e.target.value })} title="Escala">
          <option value="auto">Escala automática{layout && sheet.scale === 'auto' ? ` (1:${layout.scale})` : ''}</option>
          {STANDARD_SCALES.map((k) => <option key={k} value={k}>1:{k.toLocaleString('es-ES')}</option>)}
        </select>
        <select value={sheet.fondo} onChange={(e) => setSheet({ ...sheet, fondo: e.target.value as typeof sheet.fondo })} title="Fondo">
          <option value="ambos">Ortofoto + Catastro</option><option value="orto">Solo ortofoto</option><option value="catastro">Solo Catastro</option><option value="ninguno">Sin fondo</option>
        </select>
      </div>
      <input placeholder="N.º de plano" value={sheet.numero} onChange={(e) => setSheet({ ...sheet, numero: e.target.value })} />
      <button disabled={!layout || !!busy} onClick={() => run('plano', async () => { if (await charge('informe')) await planPdf(); })}>{busy === 'plano' ? 'Descargando fondo y generando…' : `Plano ${sheet.paper} a 1:${layout?.scale ?? '…'} (PDF)`}</button>
      {note && <p className="hint">{note}</p>}
      <h3>Descripción de linderos</h3>
      {linderos ? (
        <>
          <p className="hint">Linderos de <strong>{linderos.finca.id}</strong> según los colindantes cargados (pestaña Catastro). Los lados sin colindante se dan como vía pública o parcela no identificada: revísalo y edítalo antes de usarlo.</p>
          <textarea rows={Math.min(8, linderos.list.length + 1)} readOnly value={linderosText(linderos.list)} />
          <div className="row-buttons">
            <button onClick={() => { void navigator.clipboard?.writeText(linderosText(linderos.list)); setNote('Linderos copiados al portapapeles.'); }}>Copiar</button>
            <button onClick={() => download(`${base}_linderos.txt`, linderosText(linderos.list), 'text/plain')}>Descargar (TXT)</button>
          </div>
        </>
      ) : <p className="hint">Carga una parcela para describir sus linderos.</p>}
      <AgeReport state={state} data={data} base={base} busy={busy} run={run} />
      <h3>Afección a colindantes</h3>
      {!affection && <p className="hint">Compara tu medición con la parcela catastral y calcula qué superficie gana o pierde cada colindante. Necesita tu parcela medida (papel «parcela») y, de la pestaña Catastro, la parcela actual y sus colindantes.</p>}
      {affection && (
        <>
          <p className="hint">Parcela catastral: <strong>{affection.cat.map((i) => i.id).join(', ')}</strong> ({affection.result.catastral.toFixed(2)} m²) · medida {affection.result.medida.toFixed(2)} m² · {affection.neigh.length} colindante(s).</p>
          {affection.neigh.length > 0 && (
            <table className="mini">
              <thead><tr><th>Colindante</th><th>Cede</th><th>Recibe</th><th></th></tr></thead>
              <tbody>
                {affection.result.colindantes.map((c) => (
                  <tr key={c.refcat}><td>{c.refcat}</td><td>{c.cede >= 0.005 ? c.cede.toFixed(2) : '—'}</td><td>{c.recibe >= 0.005 ? c.recibe.toFixed(2) : '—'}</td><td className={c.afectado ? 'warn' : 'ok'}>{c.afectado ? 'Afectado' : 'No'}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {affection.neigh.length === 0 && <p className="hint">No hay colindantes cargados: búscalos en la pestaña Catastro para ver a quién afecta.</p>}
          <button disabled={!!busy} onClick={() => run('afeccion', async () => { if (await charge('informe')) await affectionPdf(); })}>{busy === 'afeccion' ? 'Generando…' : 'Informe de afección a colindantes (PDF)'}</button>
        </>
      )}
      <h3>Paquete</h3>
      <button className="primary" disabled={!main.length || !!busy} onClick={() => run('paquete', paquete)}>{busy === 'paquete' ? 'Generando paquete…' : 'Paquete completo del trámite (ZIP)'}</button>
      <p className="hint">El paquete incluye GML de parcela y edificio, CSV, Excel, KML y los cinco documentos.</p>
    </div>
  );
}
