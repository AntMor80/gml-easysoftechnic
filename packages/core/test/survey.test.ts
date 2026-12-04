import { describe, expect, it } from 'vitest';
import { guessRole, parseSurvey, surveyCodes, surveyToPolygons, totalArea } from '../src/index.js';

describe('levantamientos', () => {
  it('lee PENZD con código y coma decimal', () => {
    const t = 'Punto;X;Y;Z;Codigo\n1;440000,00;4474000,00;650,1;LIN\n2;440010,00;4474000,00;650,2;LIN\n3;440010;4474010;650;LIN\n4;440000;4474010;650;LIN\n5;440002;4474002;650;EDI\n6;440006;4474002;650;EDI\n7;440006;4474006;650;EDI\n8;440002;4474006;650;EDI\n9;440005;4474005;650;ARBOL\n';
    const p = parseSurvey(t);
    expect(p).toHaveLength(9);
    expect(p[0]).toMatchObject({ id: '1', x: 440000, y: 4474000, z: 650.1, code: 'LIN' });
    expect(surveyCodes(p)).toEqual([{ code: 'LIN', count: 4 }, { code: 'EDI', count: 4 }, { code: 'ARBOL', count: 1 }]);
    const roles = Object.fromEntries(surveyCodes(p).map((c) => [c.code, guessRole(c.code)]));
    expect(roles).toEqual({ LIN: 'parcela', EDI: 'edificio', ARBOL: 'ignorar' });
    const r = surveyToPolygons(p, roles);
    expect(r.map((x) => [x.code, totalArea(x.polygons)])).toEqual([['LIN', 100], ['EDI', 16]]);
  });
  it('detecta PNEZD con espacios', () => {
    const p = parseSurvey('101 4474000.000 440000.000 12.3 V1\n102 4474000.000 440010.000 12.3 V1');
    expect(p[1]).toMatchObject({ id: '101'.replace('101', '102'), x: 440010, y: 4474000, code: 'V1' });
  });
  it('lee Leica GSI-8', () => {
    const p = parseSurvey('110001+00000001 81..00+40000000 82..00+47400000 83..00+00065012 71....+00000LIN\n110002+00000002 81..00+40001000 82..00+47400000 83..00+00065000 71....+00000LIN');
    expect(p[0]).toMatchObject({ id: '1', x: 40000, y: 47400, code: 'LIN' });
    expect(p[1]!.x).toBe(40001);
  });
});
