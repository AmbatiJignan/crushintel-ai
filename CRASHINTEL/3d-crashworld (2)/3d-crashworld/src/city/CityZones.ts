export type DistrictId =
  | 'highway'
  | 'cbd'
  | 'residential'
  | 'commercial'
  | 'industrial'
  | 'green_zone';

export interface CityDistrict {
  id: DistrictId;
  name: string;
  shortLabel: string;
  description: string;
  center: [number, number, number];
  radius: number;
  accentColor: string;
  cameraOffset: [number, number, number];
}

export const CITY_DISTRICTS: CityDistrict[] = [
  {
    id: 'highway',
    name: 'Highway Corridor & Flyover',
    shortLabel: 'Highway',
    description:
      '6-lane National Highway corridor with multi-level flyover interchange, ramps, and service roads.',
    center: [-140, 0, 120],
    radius: 340,
    accentColor: '#3b82f6',
    cameraOffset: [-280, 145, 340],
  },
  {
    id: 'cbd',
    name: 'Central Business District',
    shortLabel: 'CBD / IT Park',
    description:
      'High-rise corporate towers, glass IT campuses, and signature central spire overlooking the lakefront.',
    center: [0, 0, -240],
    radius: 320,
    accentColor: '#0ea5e9',
    cameraOffset: [-210, 130, 260],
  },
  {
    id: 'commercial',
    name: 'Commercial Boulevard',
    shortLabel: 'Commercial',
    description:
      'Wide urban avenue with retail complexes, hotels, glass shopfronts, bus shelters, and signalized junctions.',
    center: [-290, 0, -60],
    radius: 260,
    accentColor: '#f59e0b',
    cameraOffset: [-150, 75, 190],
  },
  {
    id: 'residential',
    name: 'Residential Neighbourhood',
    shortLabel: 'Residential',
    description:
      'Mid-rise Indian apartment blocks, independent two/three-storey houses, compound walls, and tree-lined streets.',
    center: [340, 0, 190],
    radius: 320,
    accentColor: '#10b981',
    cameraOffset: [210, 105, 250],
  },
  {
    id: 'industrial',
    name: 'Industrial & Transit Zone',
    shortLabel: 'Industrial',
    description:
      'Warehouses, logistics yards, bus terminal, railway station complex, and emergency public infrastructure.',
    center: [-460, 0, 420],
    radius: 300,
    accentColor: '#8b5cf6',
    cameraOffset: [-220, 115, 250],
  },
  {
    id: 'green_zone',
    name: 'Lakefront & Green Belt',
    shortLabel: 'Green Zone',
    description:
      'Natural lake & river channel, embankments, landscaped urban park, and surrounding hillside vegetation.',
    center: [480, 0, -260],
    radius: 380,
    accentColor: '#22c55e',
    cameraOffset: [-260, 110, 240],
  },
];

export function getDistrictById(id: DistrictId): CityDistrict {
  return CITY_DISTRICTS.find((d) => d.id === id) ?? CITY_DISTRICTS[0];
}
