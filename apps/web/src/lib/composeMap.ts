/** Une las imágenes de fondo y el dibujo vectorial (SVG) en una sola imagen JPEG para los informes. */
export async function composeMap(backgrounds: string[], svg: string, w: number, h: number, scale = 2.5): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const load = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se ha podido dibujar la imagen'));
    img.src = src;
  });
  for (const b of backgrounds) {
    try { ctx.drawImage(await load(b), 0, 0, canvas.width, canvas.height); } catch { /* fondo que no se puede dibujar */ }
  }
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try { ctx.drawImage(await load(url), 0, 0, canvas.width, canvas.height); } finally { URL.revokeObjectURL(url); }
  return canvas.toDataURL('image/jpeg', 0.88);
}
