import { describe, expect, it } from 'vitest';
import { esriPrj, parseKml, parseKmz, prjToEpsg, readShapefileZip, toKml, toKmz, toShapefileZip, totalArea } from '../src/index.js';

const parcela = {
  id: '9872023VH5797S',
  polygons: [{
    exterior: [[440000, 4474000], [440050, 4474000], [440050, 4474040], [440000, 4474040]] as [number, number][],
    interiors: [[[440010, 4474010], [440020, 4474010], [440020, 4474020], [440010, 4474020]]] as [number, number][][],
  }],
  properties: { titular: 'Pérez' },
};

describe('importar KML, KMZ y Shapefile', () => {
  it('lee de vuelta un KML y un KMZ exportados', () => {
    const k = parseKml(toKml([parcela], 25830), 25830);
    expect(k.features).toHaveLength(1);
    expect(k.features[0]!.polygons[0]!.interiors).toHaveLength(1);
    expect(totalArea(k.features[0]!.polygons)).toBeCloseTo(1900, 0);
    expect(parseKmz(toKmz([parcela], 25830), 25830).features[0]!.polygons[0]!.exterior.length).toBe(5);
  });

  it('acepta una línea cerrada como recinto', () => {
    const kml = `<kml><Document><Placemark><name>Huerto</name><LineString><coordinates>-3.7,40.4,0 -3.699,40.4,0 -3.699,40.401,0 -3.7,40.4,0</coordinates></LineString></Placemark></Document></kml>`;
    const k = parseKml(kml, 25830);
    expect(k.features[0]!.id).toBe('Huerto');
    expect(k.features[0]!.polygons[0]!.exterior[0]![0]).toBeGreaterThan(400000);
  });

  it('lee de vuelta un Shapefile con su .prj y atributos', () => {
    const r = readShapefileZip(toShapefileZip([parcela], 25830, 'fincas'), 25830);
    expect(r.warnings).toEqual([]);
    expect(r.features).toHaveLength(1);
    expect(totalArea(r.features[0]!.polygons)).toBeCloseTo(1900, 3);
    expect(r.features[0]!.id).toBe('9872023VH5797S');
    const otro = readShapefileZip(toShapefileZip([parcela], 25830), 25829);
    expect(otro.features[0]!.polygons[0]!.exterior[0]![0]).toBeGreaterThan(900000);
  });

  it('reconoce el sistema de un .prj', () => {
    expect(prjToEpsg(esriPrj(25830))).toBe(25830);
    expect(prjToEpsg(esriPrj(4326))).toBe(4326);
    expect(prjToEpsg('PROJCS["ED50 / UTM zone 30N",GEOGCS["ED50",DATUM["European_Datum_1950"]],PARAMETER["central_meridian",-3]]')).toBe(23030);
  });
});
