export function download(name: string, content: string | Uint8Array | Blob, mime = 'application/octet-stream') {
  const blob = content instanceof Blob ? content : new Blob([typeof content === "string" ? content : (content as Uint8Array<ArrayBuffer>)], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Nombre de archivo seguro: sin tildes ni símbolos (algunos navegadores rechazan otros caracteres). */
export const safeName = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '_').slice(0, 80) || 'archivo';
