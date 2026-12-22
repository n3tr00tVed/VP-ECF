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
  ],
  2: [
    { code: '312301', name: 'Applied Mathematics' },
    { code: '312303', name: 'Programming In C' },
  ],
  3: [
    { code: '313301', name: 'Data Structure Using C' },
    { code: '313302', name: 'Database Management System' },
    { code: '313305', name: 'Digital Techniques and Microprocessors' },
    { code: '313304', name: 'Object Oriented Programming Using C++' },
  ],
  4: [
    { code: '314317', name: 'Java Programming' },
    { code: '314318', name: 'Data Communication and Computer Network' },
    { code: '314319', name: 'Information Security' },
  ],
  5: [
    { code: '315319', name: 'Operating System' },
    { code: '315332', name: 'Software Engineering and Testing' },
    { code: '315321', name: 'Advance Computer Network' },
    { code: '315324', name: 'Advance Database Management' },
    { code: '315326', name: 'Data Analytics' },
  ],
  6: [
    { code: '316325', name: 'Wireless and Mobile Network' },
    { code: '316315', name: 'Digital Forensic and Hacking Techniques' },
    { code: '316316', name: 'Machine Learning' },
    { code: '316321', name: 'Data Warehousing with Mining Techniques' },
  ],
};

const CO: Record<number, CourseOption[]> = {
  1: [
    { code: '311302', name: 'Basic Mathematics' },
    { code: '311303', name: 'Communication Skills (English)' },
    { code: '311305', name: 'Basic Science (Physics / Chemistry)' },
    { code: '311001', name: 'Fundamentals of ICT' },
    { code: '311002', name: 'Engineering Workshop Practice (Computer Group)' },
    { code: '311003', name: 'Yoga and Meditation' },
    { code: '311008', name: 'Engineering Graphics (Electronics, Computer and Allied Branches)' },
  ],
  2: [
    { code: '312301', name: 'Applied Mathematics' },
    { code: '312302', name: 'Basic Electrical and Electronics Engineering' },
    { code: '312303', name: 'Programming in C' },
    { code: '312001', name: 'Linux Basics' },
    { code: '312002', name: 'Professional Communication' },
    { code: '312003', name: 'Social and Life Skills' },
    { code: '312004', name: 'Web Page Designing' },
  ],
  3: [
    { code: '313301', name: 'Data Structure Using C' },
    { code: '313302', name: 'Database Management System' },
    { code: '313303', name: 'Digital Techniques' },
    { code: '313304', name: 'Object Oriented Programming Using C++' },
    { code: '313001', name: 'Computer Graphics' },
    { code: '313002', name: 'Essence of Indian Constitution' },
  ],
  4: [
    { code: '314301', name: 'Environmental Education and Sustainability' },
    { code: '314317', name: 'Java Programming' },
    { code: '314318', name: 'Data Communication and Computer Network' },
    { code: '314321', name: 'Microprocessor Programming' },
    { code: '314004', name: 'Python Programming' },
    { code: '314005', name: 'UI/UX Design' },
  ],
  5: [
    { code: '315319', name: 'Operating System' },
    { code: '315323', name: 'Software Engineering' },
    { code: '315002', name: 'Entrepreneurship Development and Startups' },
    { code: '315003', name: 'Seminar and Project Initiation Course' },
    { code: '315004', name: 'Internship (12 weeks)' },
    { code: '315321', name: 'Advance Computer Network' },
    { code: '315325', name: 'Cloud Computing' },
    { code: '315326', name: 'Data Analytics' },
  ],
  6: [
    { code: '315301', name: 'Management' },
    { code: '316313', name: 'Emerging Trends in Computer Engineering and Information Technology' },
    { code: '316314', name: 'Software Testing' },
    { code: '316005', name: 'Client Side Scripting' },
    { code: '316006', name: 'Mobile Application Development' },
    { code: '316004', name: 'Capstone Project' },
    { code: '316315', name: 'Digital Forensic and Hacking Techniques' },
    { code: '316316', name: 'Machine Learning' },
    { code: '316317', name: 'Network and Information Security' },
    { code: '316375', name: 'Rest Ful Web Designing and Internet Data Exchange' },
  ],
};

const EJ: Record<number, CourseOption[]> = {
  1: [
    { code: '311302', name: 'Basic Mathematics' },
    { code: '311303', name: 'Communication Skills (English)' },
    { code: '311305', name: 'Basic Science (Physics / Chemistry)' },
    { code: '311001', name: 'Fundamentals of ICT' },
    { code: '311003', name: 'Yoga and Meditation' },
    { code: '311007', name: 'Engineering Workshop Practice (Electronics Group)' },
    { code: '311008', name: 'Engineering Graphics (Electronics, Computer and Allied Branches)' },
  ],
  2: [
    { code: '312301', name: 'Applied Mathematics' },
    { code: '312314', name: 'Basic Electronics' },
    { code: '312315', name: 'Elements of Electrical Engineering' },
    { code: '312316', name: 'Electronic Materials & Components' },
    { code: '312002', name: 'Professional Communication' },
    { code: '312003', name: 'Social and Life Skills' },
    { code: '312008', name: 'Electronics Workshop Practice' },
    { code: '312009', name: "Programming in 'C' Language" },
  ],
  3: [
    { code: '313303', name: 'Digital Techniques' },
    { code: '313324', name: 'Analog Electronics' },
    { code: '313325', name: 'Circuits & Networks' },
    { code: '313326', name: 'Principles of Electronic Communication' },
    { code: '313002', name: 'Essence of Indian Constitution' },
    { code: '313011', name: 'Basic Python Programming' },
    { code: '313012', name: 'Electronic Measurements & Instrumentation' },
  ],
  4: [
    { code: '314301', name: 'Environmental Education and Sustainability' },
    { code: '314326', name: 'Digital Communication Systems' },
    { code: '314327', name: 'Consumer Electronic Systems' },
    { code: '314328', name: 'Microcontroller & Applications' },
    { code: '314363', name: 'Basic Power Electronics' },
    { code: '314009', name: 'Electronic Equipment Maintenance & Simulation' },
  ],
  5: [
    { code: '315338', name: 'Embedded System' },
    { code: '315339', name: 'Mobile & Wireless Communication' },
    { code: '315002', name: 'Entrepreneurship Development and Startups' },
    { code: '315003', name: 'Seminar and Project Initiation Course' },
    { code: '315004', name: 'Internship (12 weeks)' },
    { code: '315340', name: 'Advance Power Electronics' },
    { code: '315341', name: 'IOT Applications' },
    { code: '315342', name: 'Microwave Engineering & Radar System' },
  ],
  6: [
    { code: '315301', name: 'Management' },
    { code: '316337', name: 'Emerging Trends in Electronics' },
    { code: '316332', name: 'Optical Network and Satellite Communication' },
    { code: '316338', name: 'Computer Network & Data Communication' },
    { code: '316004', name: 'Capstone Project' },
    { code: '316334', name: 'Automation & PLC' },
    { code: '316335', name: 'Drone Technology' },
    { code: '316340', name: 'VLSI Applications' },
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
  ...build('EJ', EJ), // alias
};

export function getCourseOptions(department: string, semester: number): CourseOption[] {
  return COURSES_BY_DEPT_SEM[`${department}-${semester}`] ?? [];
}
