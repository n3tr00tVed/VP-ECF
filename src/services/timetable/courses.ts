export type CourseOption = { code: string; name: string };

/**
 * Course options per department + semester.
 * Fill these with the real course code/name list.
 * Key format: `${department}-${semester}` e.g. "IF-1", "CO-3", "TE-6".
 */
export const COURSES_BY_DEPT_SEM: Record<string, CourseOption[]> = {
  'IF-1': [],
  'IF-2': [],
  'IF-3': [],
  'IF-4': [],
  'IF-5': [],
  'IF-6': [],
  'CO-1': [],
  'CO-2': [],
  'CO-3': [],
  'CO-4': [],
  'CO-5': [],
  'CO-6': [],
  'TE-1': [],
  'TE-2': [],
  'TE-3': [],
  'TE-4': [],
  'TE-5': [],
  'TE-6': [],
};

export function getCourseOptions(department: string, semester: number): CourseOption[] {
  return COURSES_BY_DEPT_SEM[`${department}-${semester}`] ?? [];
}
