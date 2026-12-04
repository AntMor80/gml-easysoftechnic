import { registerEd50Grid } from '@gml/core';

/** Rejilla NTv2 guardada en este equipo (IndexedDB) para no tener que cargarla cada vez. */
const DB = 'gml-easysoftechnic-rejillas';

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('sin almacenamiento'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('rejillas');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(new Error('sin almacenamiento'));
  });
}

export async function saveGrid(name: string, buf: ArrayBuffer): Promise<void> {
  registerEd50Grid(buf, 'PENR2009');
  try {
    const d = await db();
    await new Promise<void>((res, rej) => { const t = d.transaction('rejillas', 'readwrite'); t.objectStore('rejillas').put({ name, buf }, 'ed50'); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
  } catch { /* se usa solo en esta sesión */ }
}

/** Carga la rejilla guardada, si la hay. Devuelve su nombre de archivo. */
export async function loadSavedGrid(): Promise<string | undefined> {
  try {
    const d = await db();
    const v = await new Promise<{ name: string; buf: ArrayBuffer } | undefined>((res, rej) => { const r = d.transaction('rejillas').objectStore('rejillas').get('ed50'); r.onsuccess = () => res(r.result as never); r.onerror = () => rej(r.error); });
    if (!v) return undefined;
    registerEd50Grid(v.buf, 'PENR2009');
    return v.name;
  } catch { return undefined; }
}
