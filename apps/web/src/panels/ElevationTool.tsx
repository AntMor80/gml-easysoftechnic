import { useEffect, useState } from 'react';
import { closeRing, type Point } from '@gml/core';
import type { Item } from '../lib/state';
import type { MapMode } from '../map/MapView';
import { lineTarget } from '../lib/lineTarget';
import { elevations } from '../lib/elevation';
import { download, safeName } from '../lib/download';

const f2 = (n: number) => n.toFixed(2).replace('.', ',');

/** Cotas de los vértices y perfil del terreno con el modelo digital del IGN. */
export function ElevationTool({ item, epsg, mode, setMode }: { item: Item; epsg: number; mode?: MapMode; setMode?: (m: MapMode) => void }) {
  const [z, setZ] = useState<{ uid: string; pts: Point[]; z: (number | undefined)[] }>();
  const [busy, setBusy] = useState('');
  const [profile, setProfile] = useState<{ d: number; z: number }[]>();
  const [err, setErr] = useState('');
  const picking = mode === 'line' && lineTarget.current === 'profile';

  useEffect(() => {
    const on = async (e: Event) => {
      if (lineTarget.current !== 'profile') return;
      setMode?.('select');
      const line = (e as CustomEvent<Point[]>).detail;
      // 60 puntos repartidos a lo largo de la línea.
      const segs = line.slice(1).map((b, i) => ({ a: line[i]!, b, l: Math.hypot(b[0] - line[i]![0], b[1] - line[i]![1]) }));
      const total = segs.reduce((s, x) => s + x.l, 0);
      const pts: { d: number; p: Point }[] = [];
      for (let k = 0; k <= 60; k++) {
        let d = (total * k) / 60, acc = 0;
        const s = segs.find((x) => (acc + x.l >= d - 1e-9 ? true : ((acc += x.l), false))) ?? segs[segs.length - 1]!;
        const t = s.l ? Math.min(1, (d - acc) / s.l) : 0;
        pts.push({ d: (total * k) / 60, p: [s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t] });
        d = 0;
      }
      setBusy('perfil'); setErr('');
      try {
        const zs = await elevations(pts.map((x) => x.p), epsg, (n) => setBusy(`perfil ${n}/${pts.length}`));
        const prof = pts.map((x, i) => ({ d: x.d, z: zs[i]! })).filter((x) => x.z !== undefined);
        if (prof.length < 2) setErr('El servicio de cotas del IGN no ha respondido.');
        setProfile(prof);
      } finally { setBusy(''); }
    };
    const h = (e: Event) => void on(e);
    window.addEventListener('gml-line', h);
    return () => window.removeEventListener('gml-line', h);
  }, [epsg, setMode]);

  const vertexZ = async () => {
    const pts = closeRing(item.polygons[0]!.exterior).slice(0, -1);
    setBusy('cotas'); setErr('');
    try {
      const zs = await elevations(pts, epsg, (n) => setBusy(`cotas ${n}/${pts.length}`));
      if (zs.every((v) => v === undefined)) setErr('El servicio de cotas del IGN no ha respondido.');
      setZ({ uid: item.uid, pts, z: zs });
    } finally { setBusy(''); }
  };

  const zs = z?.uid === item.uid ? z : undefined;
  const valid = zs?.z.filter((v): v is number => v !== undefined) ?? [];

  const chart = (() => {
    if (!profile || profile.length < 2) return null;
    const W = 300, H = 120, P = 26;
    const dmax = profile[profile.length - 1]!.d, zmin = Math.min(...profile.map((p) => p.z)), zmax = Math.max(...profile.map((p) => p.z));
    const zr = Math.max(zmax - zmin, 1);
    const X = (d: number) => P + ((W - P - 6) * d) / dmax, Y = (v: number) => H - 16 - ((H - 26) * (v - zmin)) / zr;
    const path = profile.map((p, i) => `${i ? 'L' : 'M'}${X(p.d).toFixed(1)} ${Y(p.z).toFixed(1)}`).join('');
    const slope = ((profile[profile.length - 1]!.z - profile[0]!.z) / dmax) * 100;
    return (
      <>
        <svg viewBox={`0 0 ${W} ${H}`} className="profile">
          <path d={`${path}L${X(dmax)} ${H - 16}L${X(0)} ${H - 16}Z`} fill="rgba(31,95,191,.15)" />
          <path d={path} fill="none" stroke="#1f5fbf" strokeWidth="1.5" />
          <text x="2" y={Y(zmax) + 3} fontSize="8">{zmax.toFixed(0)}</text>
          <text x="2" y={Y(zmin) + 3} fontSize="8">{zmin.toFixed(0)}</text>
          <text x={P} y={H - 4} fontSize="8">0</text>
          <text x={W - 6} y={H - 4} fontSize="8" textAnchor="end">{dmax.toFixed(0)} m</text>
        </svg>
        <p className="hint">Longitud {f2(dmax)} m · cota mín. {f2(zmin)} · máx. {f2(zmax)} · desnivel {f2(zmax - zmin)} m · pendiente media {f2(slope)} %</p>
        <button onClick={() => download('perfil.csv', '﻿Distancia;Cota\r\n' + profile.map((p) => `${f2(p.d)};${f2(p.z)}`).join('\r\n'), 'text/csv')}>Descargar perfil (CSV)</button>
      </>
    );
  })();

  return (
    <details className="transform-tool">
      <summary>Cotas y perfil del terreno</summary>
      <p className="hint">Cotas del modelo digital del terreno del IGN (paso de malla de 5 m, precisión de alrededor de 1 m). Orientativas: no sustituyen a un levantamiento.</p>
      <div className="row-buttons">
        <button disabled={!!busy} onClick={() => void vertexZ()}>{busy.startsWith('cotas') ? `Consultando ${busy.slice(6)}…` : 'Cotas de los vértices'}</button>
        <button disabled={!!busy && !picking} className={picking ? 'primary' : ''} onClick={() => { if (picking) setMode?.('select'); else { lineTarget.current = 'profile'; setMode?.('line'); } }}>{busy.startsWith('perfil') ? `Consultando ${busy.slice(7)}…` : picking ? 'Dibuja la línea en el mapa (doble clic para terminar)' : 'Perfil: dibujar una línea'}</button>
      </div>
      {err && <p className="bad">{err}</p>}
      {zs && valid.length > 0 && (
        <>
          <table className="mini">
            <thead><tr><th>Vértice</th><th>Cota (m)</th></tr></thead>
            <tbody>{zs.z.map((v, i) => <tr key={i}><td>{i + 1}</td><td>{v === undefined ? '—' : f2(v)}</td></tr>)}</tbody>
          </table>
          <p className="hint">Cota mínima {f2(Math.min(...valid))} m · máxima {f2(Math.max(...valid))} m · desnivel {f2(Math.max(...valid) - Math.min(...valid))} m</p>
          <button onClick={() => download(`${safeName(item.id)}_cotas.csv`, '﻿Vertice;X;Y;Z\r\n' + zs.pts.map((p, i) => `${i + 1};${f2(p[0])};${f2(p[1])};${zs.z[i] === undefined ? '' : f2(zs.z[i]!)}`).join('\r\n'), 'text/csv')}>Descargar X, Y, Z (CSV)</button>
        </>
      )}
      {chart}
    </details>
  );
}
