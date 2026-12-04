import { CATASTRO_HOST, catastroMapUrl, pnoaMapUrl, type MapRequest } from '@gml/core';
import { desktop } from './desktop';
import { DEV_MODE } from './credits';

const toDataUrl = (b: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(new Error('No se ha podido leer la imagen'));
  r.readAsDataURL(b);
});

async function image(url: string, init?: RequestInit): Promise<string> {
  const res = await fetch(url, init);
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !type.startsWith('image/')) throw new Error('El servicio no ha devuelto la imagen');
  return toDataUrl(await res.blob());
}

/** Ortofoto PNOA del IGN para la extensión (el IGN permite pedirla desde el navegador). */
export const pnoaImage = (m: MapRequest) => image(pnoaMapUrl(m));

/** Imagen del Catastro: el escritorio la pide directamente; la web, a través del servidor. */
export async function catastroImage(m: MapRequest): Promise<string> {
  const url = catastroMapUrl(m);
  if (desktop?.fetchCatastroImage) return desktop.fetchCatastroImage(url);
  if (location.protocol === 'file:') return image(url);
  if (DEV_MODE) return image(url.replace(`https://${CATASTRO_HOST}`, '/ovc'));
  const q = new URLSearchParams({ bbox: m.bbox.join(','), epsg: String(m.epsg), width: String(m.width), height: String(m.height) });
  return image(`/api/catastro-mapa?${q}`, { credentials: 'same-origin' });
}

/**
 * Servicios de afecciones: directo desde el navegador si el servidor lo permite (CORS);
 * si no, a través del escritorio o del servidor propio.
 */
export async function wmsFetch(url: string, asImage: boolean): Promise<string> {
  if (desktop?.fetchWms) return desktop.fetchWms(url, asImage);
  const viaDirect = async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`El servicio no responde (error ${res.status})`);
    return asImage ? toDataUrlChecked(res) : res.text();
  };
  try {
    return await viaDirect();
  } catch (e) {
    if (location.protocol === 'file:' || DEV_MODE) throw e;
    const res = await fetch(`/api/wms?${new URLSearchParams({ url })}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('El servicio no responde');
    return asImage ? toDataUrlChecked(res) : res.text();
  }
}

async function toDataUrlChecked(res: Response): Promise<string> {
  const type = res.headers.get('content-type') ?? '';
  if (!type.startsWith('image/')) throw new Error('El servicio no ha devuelto la imagen');
  return toDataUrl(await res.blob());
}
