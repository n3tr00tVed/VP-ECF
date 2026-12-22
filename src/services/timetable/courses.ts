export type CourseOption = { code: string; name: string };

/**
 * Course options per department + semester (MSBTE K-Scheme).
 * Key format: `${department}-${semester}` e.g. "IF-1", "CO-3", "TE-6".
 * TE/EJ are treated as the same department (Electronics & Telecommunication).
 */
const IF: Record<number, CourseOption[]> = {
  1: [
    { code: '311302', name: 'Basic Mathematics' },
    { code: '311303', name: 'Communication Skills (English)' },
    { code: '311305', name: 'Basic Science' },
  ],
  2: [
    { code: '312301', name: 'Applied Mathematics' },
    { code: '312302', name: 'Basic Electrical and Electronics Engineering' },
    { code: '312303', name: 'Programming in C' },
  ],
  3: [
    { code: '313301', name: 'Data Structure Using C' },
    { code: '313302', name: 'Database Management System' },
    { code: '313304', name: 'Object Oriented Programming Using C++' },
    { code: '313305', name: 'Digital Techniques and Microprocessors' },
  ],
  4: [
    { code: '314301', name: 'Environmental Education and Sustainability' },
    { code: '314317', name: 'Java Programming' },
    { code: '314318', name: 'Data Communication and Computer Network' },
    { code: '314319', name: 'Information Security' },
  ],
  5: [
    { code: '315319', name: 'Operating System' },
    { code: '315332', name: 'Software Engineering and Testing' },
    { code: '315326', name: 'Data Analytics' },
  ],
  6: [
    { code: '315301', name: 'Management' },
    { code: '316313', name: 'Emerging Trends in Computer Engineering and Information Technology' },
    { code: '316325', name: 'Wireless and Mobile Network' },
    { code: '316315', name: 'Digital Forensic and Hacking Techniques' },
  ],
};

const CO: Record<number, CourseOption[]> = {
  1: [
    { code: '311303', name: 'Communication Skills (English)' },
    { code: '311302', name: 'Basic Mathematics' },
    { code: '311305', name: 'Basic Science' },
  ],
  2: [
    { code: '312301', name: 'Applied Mathematics' },
    { code: '312303', name: 'Programming in C' },
    { code: '312302', name: 'Basic Electrical and Electronics Engineering' },
  ],
  3: [
    { code: '313301', name: 'Data Structure Using C' },
    { code: '313302', name: 'Database Management System' },
    { code: '313303', name: 'Digital Techniques' },
    { code: '313304', name: 'Object Oriented Programming Using C++' },
  ],
  4: [
    { code: '314317', name: 'Java Programming' },
    { code: '314318', name: 'Data Communication and Computer Network' },
    { code: '314321', name: 'Microprocessor Programming' },
    { code: '314301', name: 'Environmental Education and Sustainability' },
  ],
  5: [
    { code: '315319', name: 'Operating System' },
    { code: '315323', name: 'Software Engineering' },
    { code: '315321', name: 'Advance Computer Network' },
    { code: '315325', name: 'Cloud Computing' },
    { code: '315326', name: 'Data Analytics' },
  ],
  6: [
    { code: '316314', name: 'Software Testing' },
    { code: '316315', name: 'Digital Forensic and Hacking Techniques' },
    { code: '316316', name: 'Machine Learning' },
    { code: '316317', name: 'Network and Information Security' },
    { code: '315301', name: 'Management' },
  ],
};

const EJ: Record<number, CourseOption[]> = {
  1: [
    { code: '311303', name: 'Communication Skills (English)' },
    { code: '311302', name: 'Basic Mathematics' },
    { code: '311305', name: 'Basic Science' },
  ],
  2: [
    { code: '312301', name: 'Applied Mathematics' },
    { code: '312315', name: 'Elements of Electrical Engineering' },
    { code: '312314', name: 'Basic Electronics' },
  ],
  3: [
    { code: '313324', name: 'Analog Electronics' },
    { code: '313302', name: 'Database Management System' },
    { code: '313303', name: 'Digital Techniques' },
    { code: '313304', name: 'Object Oriented Programming Using C++' },
  ],
  4: [
    { code: '314317', name: 'Java Programming' },
    { code: '314327', name: 'Consumer Electronic Systems' },
    { code: '314328', name: 'Microcontroller & Applications' },
    { code: '314329', name: 'Analog & Digital Communication' },
    { code: '314301', name: 'Environmental Education and Sustainability' },
  ],
  5: [
    { code: '315353', name: 'Operating System Using Linux' },
    { code: '315338', name: 'Embedded System' },
    { code: '315326', name: 'Data Analytics' },
    { code: '315341', name: 'IOT Applications' },
    { code: '315342', name: 'Microwave Engineering & Radar System' },
  ],
  6: [
    { code: '316332', name: 'Optical Network and Satellite Communication' },
    { code: '316338', name: 'Computer Network & Data Communication' },
    { code: '316336', name: 'Wireless & Mobile Communication' },
    { code: '315301', name: 'Management' },
    { code: '316335', name: 'Drone Technology' },
    { code: '316345', name: 'Computer Security and Network Management' },
    { code: '316374', name: 'Solar Technology and Maintenance' },
  ],
};

function build(dept: string, bySem: Record<number, CourseOption[]>) {
  const out: Record<string, CourseOption[]> = {};
  for (const sem of [1, 2, 3, 4, 5, 6]) out[`${dept}-${sem}`] = bySem[sem] ?? [];
  return out;
}

export const COURSES_BY_DEPT_SEM: Record<string, CourseOption[]> = {
  ...build('IF', IF),
  ...build('CO', CO),
  ...build('TE', EJ),
};

export function getCourseOptions(department: string, semester: number): CourseOption[] {
  return COURSES_BY_DEPT_SEM[`${department}-${semester}`] ?? [];
}
