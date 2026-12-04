import { aggregate, builtArea, isValidCadastralReference, type Building, type ConditionOfConstruction, type CurrentUse } from '@gml/core';
import type { Item, State } from './state';

/** Datos del edificio que se guardan con el expediente (state.job). */
export interface BuildingSettings {
  cond: ConditionOfConstruction;
  use: CurrentUse | '';
  year: string;
  dwellings: string;
  gfa: string;
  /** Todos los volúmenes forman un único edificio con plantas distintas. */
  single: boolean;
}

export function buildingSettings(state: State): BuildingSettings {
  const j = state.job ?? {};
  return {
    cond: (j.bldCond as ConditionOfConstruction) || 'functional',
    use: (j.bldUse as CurrentUse | '') ?? '1_residential',
    year: j.bldYear ?? '',
    dwellings: j.bldDwellings ?? '',
    gfa: j.bldGfa ?? '',
    single: j.bldSingle !== 'no',
  };
}

export function settingsToJob(s: BuildingSettings): Record<string, string> {
  return { bldCond: s.cond, bldUse: s.use, bldYear: s.year, bldDwellings: s.dwellings, bldGfa: s.gfa, bldSingle: s.single ? 'si' : 'no' };
}

const int = (v: unknown, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : d;
};

/** Plantas de un volumen (de sus atributos, o de lo que trae el GML importado). */
export function floorsOf(i: Item): { above: number; below: number } {
  const a = i.attrs ?? {};
  return { above: int(a.floorsAbove ?? a.numberOfFloorsAboveGround, 1), below: int(a.floorsBelow ?? a.numberOfFloorsBelowGround, 0) };
}

/** Construye los edificios del GML a partir de los recintos con papel «edificio». */
export function makeBuildings(state: State, s: BuildingSettings): Building[] {
  const vols = state.items.filter((i) => i.role === 'edificio');
  if (!vols.length) return [];
  const base = {
    conditionOfConstruction: s.cond,
    currentUse: s.use || undefined,
    dateOfConstruction: s.year ? `${s.year}-01-01` : undefined,
    numberOfDwellings: s.dwellings ? Number(s.dwellings) : undefined,
  };
  if (s.single && vols.length > 1) {
    const parcel = state.items.find((i) => (i.role === 'parcela' || i.role === 'referencia') && isValidCadastralReference(i.id));
    const parts = vols.map((v) => ({ id: v.id, polygons: v.polygons, numberOfFloorsAboveGround: floorsOf(v).above, numberOfFloorsBelowGround: floorsOf(v).below }));
    return [{
      ...base,
      id: parcel?.id.slice(0, 14) ?? vols[0]!.id,
      polygons: aggregate(vols.map((v) => v.polygons)),
      numberOfFloorsAboveGround: Math.max(...parts.map((p) => p.numberOfFloorsAboveGround)),
      numberOfFloorsBelowGround: Math.max(...parts.map((p) => p.numberOfFloorsBelowGround)),
      grossFloorArea: s.gfa ? Number(s.gfa) : builtArea({ polygons: [], numberOfFloorsAboveGround: 0, parts }),
      parts,
    }];
  }
  return vols.map((v) => ({
    ...base,
    id: v.id,
    polygons: v.polygons,
    numberOfFloorsAboveGround: floorsOf(v).above,
    numberOfFloorsBelowGround: floorsOf(v).below,
    grossFloorArea: s.gfa && vols.length === 1 ? Number(s.gfa) : builtArea({ polygons: v.polygons, numberOfFloorsAboveGround: floorsOf(v).above, numberOfFloorsBelowGround: floorsOf(v).below }),
  }));
}
