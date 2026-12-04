import { describe, expect, it } from 'vitest';
import { registerEd50Grid, transformPoint } from '../src/index.js';

/** Rejilla NTv2 mínima con un desplazamiento constante (segundos de arco). */
function grid(dLat: number, dLon: number): ArrayBuffer {
  const recs: [string, 'i' | 'd' | 's', number | string][] = [
    ['NUM_OREC', 'i', 11], ['NUM_SREC', 'i', 11], ['NUM_FILE', 'i', 1], ['GS_TYPE', 's', 'SECONDS'], ['VERSION', 's', 'NTv2.0'],
    ['SYSTEM_F', 's', 'ED50'], ['SYSTEM_T', 's', 'ETRS89'], ['MAJOR_F', 'd', 6378388], ['MINOR_F', 'd', 6356911.946], ['MAJOR_T', 'd', 6378137], ['MINOR_T', 'd', 6356752.314],
    ['SUB_NAME', 's', 'TEST'], ['PARENT', 's', 'NONE'], ['CREATED', 's', ''], ['UPDATED', 's', ''],
    // Latitudes y longitudes en segundos (longitud positiva hacia el OESTE): 36..44 N, 10 W..4 E.
    ['S_LAT', 'd', 36 * 3600], ['N_LAT', 'd', 44 * 3600], ['E_LONG', 'd', -4 * 3600], ['W_LONG', 'd', 10 * 3600],
    ['LAT_INC', 'd', 3600], ['LONG_INC', 'd', 3600], ['GS_COUNT', 'i', 9 * 15],
  ];
  const n = 9 * 15;
  const buf = new ArrayBuffer(recs.length * 16 + n * 16 + 16);
  const v = new DataView(buf);
  const u8 = new Uint8Array(buf);
  recs.forEach(([name, t, val], i) => {
    const o = i * 16;
    for (let k = 0; k < 8; k++) u8[o + k] = (name.padEnd(8, ' ')).charCodeAt(k);
    if (t === 'i') v.setInt32(o + 8, val as number, true);
    else if (t === 'd') v.setFloat64(o + 8, val as number, true);
    else for (let k = 0; k < 8; k++) u8[o + 8 + k] = String(val).padEnd(8, ' ').charCodeAt(k);
  });
  for (let r = 0; r < n; r++) {
    const o = recs.length * 16 + r * 16;
    v.setFloat32(o, dLat, true); v.setFloat32(o + 4, dLon, true); v.setFloat32(o + 8, 0, true); v.setFloat32(o + 12, 0, true);
  }
  return buf;
}

describe('rejilla NTv2', () => {
  it('cambia la transformación ED50 → ETRS89 al cargar la rejilla', () => {
    const p: [number, number] = [440000, 4474000];
    const before = transformPoint(p, 23030, 25830);
    registerEd50Grid(grid(-3.6, 4.0), 'TEST');
    const after = transformPoint(p, 23030, 25830);
    expect(Math.hypot(after[0] - before[0], after[1] - before[1])).toBeGreaterThan(1);
    // Desplazamiento de unos -3,6" en latitud ≈ -111 m al sur, más la diferencia de elipsoide.
    expect(after[1]).toBeLessThan(p[1]);
  });
});
