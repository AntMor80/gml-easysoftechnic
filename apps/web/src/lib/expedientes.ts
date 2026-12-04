/**
 * Expedientes: el trabajo completo (recintos, sistema de referencia, datos del cliente y del
 * informe) guardado en este equipo (IndexedDB) o en un archivo .gmlexp para retomarlo después.
 */
import type { ExpedienteMeta, Item, State } from './state';

export const FORMAT = 'gml-easysoftechnic-expediente';
export const AUTOSAVE_ID = '__ultima_sesion';

export interface ExpedienteFile {
  formato: typeof FORMAT;
  version: 1;
  guardado: string;
  meta: ExpedienteMeta;
  epsg: number;
  items: Item[];
  job?: Record<string, string>;
}

export interface ExpedienteSummary {
  id: string;
  nombre: string;
  cliente?: string;
  guardado: string;
  recintos: number;
}

export function serialize(state: State, meta: ExpedienteMeta): ExpedienteFile {
  return { formato: FORMAT, version: 1, guardado: new Date().toISOString(), meta, epsg: state.epsg, items: state.items, job: state.job };
}

export function parseExpediente(text: string): ExpedienteFile {
  let data: ExpedienteFile;
  try { data = JSON.parse(text) as ExpedienteFile; } catch { throw new Error('El archivo no es un expediente válido.'); }
  if (data?.formato !== FORMAT || !Array.isArray(data.items) || typeof data.epsg !== 'number') throw new Error('El archivo no es un expediente de GML EasySoftechnic.');
  return data;
}

const DB = 'gml-easysoftechnic';
const STORE = 'expedientes';

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('Este navegador no permite guardar expedientes. Usa «Guardar como archivo».'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'meta.id' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(new Error('No se ha podido abrir el almacén de expedientes de este equipo.'));
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = fn(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Error del almacén de expedientes.'));
  });
}

export const saveLocal = (e: ExpedienteFile) => tx('readwrite', (s) => s.put(e)).then(() => undefined);
export const getLocal = (id: string) => tx<ExpedienteFile | undefined>('readonly', (s) => s.get(id));
export const deleteLocal = (id: string) => tx('readwrite', (s) => s.delete(id)).then(() => undefined);
export async function listLocal(): Promise<ExpedienteSummary[]> {
  const all = await tx<ExpedienteFile[]>('readonly', (s) => s.getAll());
  return all
    .map((e) => ({ id: e.meta.id, nombre: e.meta.nombre, cliente: e.meta.cliente, guardado: e.guardado, recintos: e.items.length }))
    .sort((a, b) => b.guardado.localeCompare(a.guardado));
}
