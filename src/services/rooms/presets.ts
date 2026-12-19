export const FIXED_ROOM_PRESETS = [
  { block: 'V Block', rooms: [
    { name: 'V002', capacity: 37 },
    { name: 'V003', capacity: 37 },
    { name: 'V004', capacity: 36 },
    { name: 'V012', capacity: 31 },
    { name: 'V013', capacity: 38 },
    { name: 'V014', capacity: 30 },
    { name: 'V009', capacity: 38 },
  ] },
  { block: 'W Block', rooms: [
    { name: 'W001', capacity: 31 },
    { name: 'W002', capacity: 34 },
    { name: 'W003', capacity: 35 },
    { name: 'W004', capacity: 33 },
    { name: 'W005', capacity: 34 },
    { name: 'W006', capacity: 22 },
    { name: 'W007', capacity: 36 },
    { name: 'W008', capacity: 32 },
  ] },
  { block: 'Second Floor', rooms: [
    { name: 'V201', capacity: 36 },
    { name: 'V202', capacity: 40 },
    { name: 'V203', capacity: 33 },
    { name: 'V207', capacity: 34 },
    { name: 'V208', capacity: 40 },
    { name: 'V209', capacity: 36 },
  ] },
] as const;

export const FIXED_MAX_BENCHES: Record<string, number> = Object.fromEntries(
  FIXED_ROOM_PRESETS.flatMap((g) => g.rooms.map((r) => [r.name.toUpperCase(), r.capacity]))
);
