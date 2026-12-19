export const DEPARTMENTS = [
  { code: 'IF', name: 'Information Technology', label: 'IF - Information Technology' },
  { code: 'CO', name: 'Computer Engineering', label: 'CO - Computer Engineering' },
  { code: 'TE', name: 'Electronics and Computer Technology', label: 'TE - Electronics and Computer Technology' },
] as const;

export const DEPARTMENT_OPTIONS = [
  { value: '', label: 'Select department' },
  ...DEPARTMENTS.map((d) => ({ value: d.code, label: d.label })),
];


export const DIVISION_OPTIONS = [
  { value: '', label: 'Select division' },
  { value: 'A', label: 'A' },
  { value: 'B', label: 'B' },
  { value: 'C', label: 'C' },
  { value: 'D', label: 'D' },
];
