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

import { builtArea, parseGml, writeBuildingGml } from '../src/index.js';
describe('edificio por plantas', () => {
  it('escribe volúmenes (BuildingPart) y calcula la superficie construida', () => {
    const sq = (x0: number, y0: number, x1: number, y1: number) => ({ exterior: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][], interiors: [] });
    const b = {
      id: '1234567VK1234S', polygons: [sq(0, 0, 20, 10)], numberOfFloorsAboveGround: 3, conditionOfConstruction: 'functional' as const,
      parts: [
        { id: 'a', polygons: [sq(0, 0, 10, 10)], numberOfFloorsAboveGround: 3, numberOfFloorsBelowGround: 1 },
        { id: 'b', polygons: [sq(10, 0, 20, 10)], numberOfFloorsAboveGround: 1, numberOfFloorsBelowGround: 0 },
      ],
    };
    expect(builtArea(b)).toBe(500);
    const xml = writeBuildingGml([b], [], { epsg: 25830 });
    expect(xml).toContain('numberReturned="3"');
    expect(xml).toContain('gml:id="ES.LOCAL.BU.1234567VK1234S_part2"');
    const p = parseGml(xml);
    expect(p.features.map((f) => f.kind)).toEqual(['Building', 'BuildingPart', 'BuildingPart']);
    expect(p.features[1]!.attributes.numberOfFloorsBelowGround).toBe('1');
  });
});

import { describeBoundaries, linderosText } from '../src/index.js';
describe('linderos', () => {
  it('agrupa lados por colindante y rumbo', () => {
    const sq = (x0: number, y0: number, x1: number, y1: number) => ({ exterior: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][], interiors: [] });
    const l = describeBoundaries(sq(0, 0, 10, 20), [{ id: 'NORTE', polygons: [sq(0, 20, 10, 30)] }, { id: 'ESTE', polygons: [sq(10, 0, 20, 20)] }]);
    expect(l.map((x) => [x.rumbo, x.colindante, x.longitud])).toEqual([['Sur', undefined, 10], ['Este', 'ESTE', 20], ['Norte', 'NORTE', 10], ['Oeste', undefined, 20]]);
    expect(linderosText(l)).toContain('Norte: en línea recta de 10,00 m, entre los vértices 3 y 4, con la parcela NORTE.');
  });
});
