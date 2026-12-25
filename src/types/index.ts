/**
 * Core type definitions for the institution-ready exam cell workspace.

 *
 * Central rule:
 *   Student Data → Examination → Seating Arrangement → Seating-dependent Documents
 *
 * The SeatingArrangement is the single source of truth for every generated
 * document. Documents never keep their own copy of the student/seating data;
 * they record the arrangement version they were generated from.
 *
 * Persistence: all access goes through the repository layer in `src/services`,
 * so the storage adapter can be replaced without changing the domain model.
 */

// ============================================================================
// Student & Academic Data
// ============================================================================

export interface Student {
  id: string;
  /** Owning dataset (import batch). */
  datasetId: string;
  /** Roll No — validated student attribute, never a database key. */
  registerNumber: string;
  /** Student Name. */
  name: string;
  /** Class — the primary grouping used for seating and gate copy filters. */
  className: string;
  /** Optional division. */
  division?: string;
  /** Optional subject. */
  subject?: string;
  /** Optional structural attributes retained for reporting. */
  department?: string;
  semester?: number;
  section?: string;
  email?: string;
  phone?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StudentDataset {
  id: string;
  name: string;
  academicYear: string;
  semester: number;
  totalStudents: number;
  departments: string[];
  sections: string[];
  uploadedAt: string;
  fileName: string;
  /** SHA-256 hash of the source file, used for duplicate-import detection. */
  fileHash: string;
}

// ============================================================================
// Question Bank (Q-Bank)
// ============================================================================

export type QuestionBankType = 'short' | 'long' | 'mcq';

export type QuestionBankDifficulty = 'easy' | 'moderate' | 'hard';

/**
 * A master question, authored once and reusable across examination papers.
 * Questions are workspace-global (not exam-scoped): an exam paper picks from
 * the bank, it never owns the questions.
 */
export interface QuestionBankItem {
  id: string;
  /** Subject/course name (e.g., "Data Structures"). */
  subject: string;
  /** Optional class/section label shown with the question. */
  className?: string;
  type: QuestionBankType;
  difficulty: QuestionBankDifficulty;
  /** Marks allocated to this question (positive integer). */
  marks: number;
  questionText: string;
  /** Optional model answer / answer key. */
  answerText?: string;
  createdAt: string;
  updatedAt: string;
}

/** One section of the college question-paper format (Q1/Q2 …). */
export interface QuestionPaperSectionSpec {
  /** Custom instruction; when empty the format's wording is derived. */
  instruction?: string;
  /** Marks printed next to every option row. */
  marksPerQuestion: number;
  /** How many options a student must attempt ("Attempt any Five …"). */
  attemptCount: number;
  /** Question texts chosen from the Q-Bank, in the order they print. */
  options: string[];
}

/** Header block of the college question-paper format. */
export interface QuestionPaperSpec {
  /** Printed as "Department Of COMPUTER ENGINEERING". */
  department: string;
  /** Printed under the department line (e.g. "Class Test-2 (2026-27)"). */
  paperTitle: string;
  course?: string;
  subject?: string;
  /** Raw time text (e.g. "1.5 Hour"). */
  time?: string;
  sections: QuestionPaperSectionSpec[];
}

// ============================================================================
// Blocks, Rooms, Benches and Seats
// ============================================================================

export interface Block {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Room {
  id: string;
  /** Block the room belongs to. */
  block: string;
  /** Room number as printed on the door (e.g., "101"). */
  roomNumber: string;
  /** Descriptive room name (e.g., "Physics Lab"). */
  name: string;
  /** Optional class assigned to this room (legacy single-class field). */
  assignedClass?: string;
  /** Classes assigned to this room (one room can host multiple classes). */
  assignedClasses?: string[];
  building?: string;
  floor: number;
  capacity: number;
  /** Number of benches. */
  benches: number;
  /** Seats per bench. */
  seatsPerBench: number;
  /** Derived grid geometry (rows x cols) used by the visual layout. */
  rows: number;
  cols: number;
  /** Optional explicit seat layout; when absent a rectangular grid is derived. */
  layout?: SeatLayout[][];
  features: RoomFeature[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SeatLayout = 'single' | 'double' | 'aisle' | 'disabled' | 'empty';

export type RoomFeature =
  'projector' | 'ac' | 'whiteboard' | 'cctv' | 'wheelchair_accessible' | 'power_outlets';

export interface RoomCapacityValidation {
  roomId: string;
  roomName: string;
  requiredCapacity: number;
  availableCapacity: number;
  isSufficient: boolean;
  shortfall: number;
}

// ============================================================================
// Examinations
// ============================================================================

export interface ExamSession {
  id: string;
  name: string;
  academicYear: string;
  semester: number;
  /** Examination type (e.g., "Internal", "Semester End"). */
  examType: string;
  /** ISO date (YYYY-MM-DD). */
  date: string;
  /** Session label (e.g., "Forenoon", "FN", "AN"). */
  session: string;
  /** 24-hour HH:MM. */
  startTime: string;
  endTime: string;
  durationMinutes: number;
  datasetId: string;
  rooms: string[];
  status: ExamSessionStatus;
  createdAt: string;
  updatedAt: string;
}

export type ExamSessionStatus = 'draft' | 'completed';

export interface ExamSessionWithDetails extends ExamSession {
  datasetName: string;
  totalStudents: number;
  roomDetails: Room[];
}

// ============================================================================
// Seating Arrangement (core domain — single source of truth)
// ============================================================================

export interface SingleSeater {
  id: string;
  studentId: string;
  registerNumber: string;
  studentName: string;
  className: string;
  department?: string;
  semester?: number;
  section?: string;
  roomId: string;
  roomName: string;
  block: string;
  /** 0-indexed bench row. */
  bench: number;
  /** 0-indexed seat within the bench. */
  seat: number;
  /** Human-readable seat label (e.g., "B3-S2"). */
  seatNumber: string;
  examSessionId: string;
  version: number;
  assignedAt: string;
  assignedBy: string;
  isManualOverride: boolean;
}

export interface SeatingArrangement {
  id: string;
  examSessionId: string;
  version: number;
  seaters: SingleSeater[];
  strategy: SeatingStrategy;
  strategyConfig: SeatingStrategyConfig;
  generatedAt: string;
  generatedBy: string;
  metadata: SeatingMetadata;
  /** Whether this arrangement version has been locked for finalisation. */
  locked: boolean;
}

export interface SeatingMetadata {
  totalStudents: number;
  totalRooms: number;
  roomsUsed: RoomUsage[];
  classNameDistribution: Record<string, number>;
  /** Retained alias for reporting. */
  departmentDistribution: Record<string, number>;
  sectionDistribution: Record<string, number>;
  emptySeats: number;
  utilizationPercentage: number;
}

export interface RoomUsage {
  roomId: string;
  roomName: string;
  block: string;
  capacity: number;
  assigned: number;
  utilization: number;
}

export type SeatingStrategy =
  'sequential' | 'alternate_class' | 'mixed_class' | 'register_number' | 'custom';

export interface SeatingStrategyConfig {
  strategy: SeatingStrategy;
  /** Seed for reproducible shuffling. */
  seed?: number;
  classOrder?: string[];
  sectionOrder?: string[];
  /** Leave empty seats between students where capacity allows. */
  skipEmptySeats?: boolean;
  maxPerRoom?: number;
  keepClassesTogether?: boolean;
}

// ============================================================================
// Seating Version History (audit trail)
// ============================================================================

export interface SeatingVersion {
  id: string;
  arrangementId: string;
  version: number;
  seaters: SingleSeater[];
  changeType: VersionChangeType;
  changeDescription: string;
  changedBy: string;
  changedAt: string;
  previousVersion: number | null;
}

export type VersionChangeType =
  | 'generated'
  | 'manual_move'
  | 'bulk_move'
  | 'room_change'
  | 'strategy_regenerate'
  | 'restore'
  | 'undo'
  | 'redo';

// ============================================================================
// Document Templates (uploadable / fillable)
// ============================================================================

export type DocumentType =
  | 'seating_chart'
  | 'gate_copy'
  | 'door_copy'
  | 'attendance_sheet'
  | 'question_paper'
  | 'supervision_chart'
  | 'student_dataset'
  | 'source_file';

export type DocumentFormat = 'pdf' | 'docx' | 'xlsx' | 'html';

/** A semantic value the document engine can resolve from application data. */
export type TemplateFieldKey =
  | 'COLLEGE_NAME'
  | 'COLLEGE_CODE'
  | 'EXAMINATION_NAME'
  | 'EXAM_DATE'
  | 'SESSION'
  | 'ACADEMIC_YEAR'
  | 'SEMESTER'
  | 'CLASS'
  | 'DIVISION'
  | 'ROLL_NO'
  | 'STUDENT_NAME'
  | 'MIN_ROLL_NO'
  | 'MAX_ROLL_NO'
  | 'BLOCK_NO'
  | 'ROOM_NO'
  | 'BENCH_NO'
  | 'TOTAL_STUDENTS'
  | 'PAGE_NUMBER'
  | 'TEMPLATE_LABEL'
  | 'S_NO';

export interface TemplateField {
  key: TemplateFieldKey;
  label: string;
  description?: string;
  /** Whether the field must be mapped before a template can be activated. */
  required: boolean;
  /** True when the field is a repeating student row (loop/table). */
  repeating?: boolean;
}

/**
 * Mapping between placeholders found in an uploaded template file and the
 * system's semantic fields. `placeholders` is populated by automatic detection
 * and may be corrected by the user.
 */
export interface TemplateMapping {
  /** Single-value fields: template placeholder -> semantic key. */
  fields: Record<string, TemplateFieldKey>;
  /** For XLSX/PDF templates: the row/region that repeats for each student. */
  repeatingRow?: number;
  /** For XLSX templates: first sheet name to fill. */
  sheetName?: string;
  /** For PDF templates: absolute field placement over a static page. */
  pdfFields?: PdfFieldPlacement[];
}

export interface PdfFieldPlacement {
  key: TemplateFieldKey;
  page: number;
  x: number;
  y: number;
  size: number;
}

export interface DocumentTemplate {
  id: string;
  name: string;
  type: DocumentType;
  /** Source format of the uploaded file. `html` denotes a built-in provisional layout. */
  sourceFormat: DocumentFormat;
  /** Original uploaded filename (audit trail). */
  sourceFileName?: string;
  /** Base64 payload of the uploaded template file (never a remote URL). */
  sourceFileData?: string;
  /** Supabase Storage path when stored in the cloud bucket. */
  storagePath?: string;
  /** Semantic fields detected in / mapped for this template. */
  fields: TemplateField[];
  /** Placeholder -> semantic field mapping and repeating-region config. */
  mapping: TemplateMapping;
  /** Detected placeholder tokens in the uploaded file. */
  detectedPlaceholders: string[];
  version: number;
  isDefault: boolean;
  isActive: boolean;
  /** True for built-in provisional layouts (must never be labelled official). */
  isProvisional: boolean;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// Generated Documents
// ============================================================================

export type DocumentStatus = 'current' | 'outdated';

export interface GeneratedDocument {
  id: string;
  templateId: string;
  templateName: string;
  templateVersion: number;
  examSessionId: string;
  arrangementId: string;
  /** Seating arrangement version this document was generated from. */
  sourceSeatingVersion: number;
  type: DocumentType;
  format: DocumentFormat;
  fileName: string;
  fileSize: number;
  /** Base64 payload of the generated file so it can be re-downloaded later. */
  fileData: string;
  /** Supabase Storage path when stored in the cloud bucket (preferred in production). */
  storagePath?: string;
  /** Filters applied at generation time. */
  block?: string;
  room?: string;
  rooms?: string[];
  className?: string;
  minRollNo?: string;
  maxRollNo?: string;
  /** Document version (increments on regeneration). */
  documentVersion: number;
  status: DocumentStatus;
  generatedAt: string;
  generatedBy: string;
}

// ============================================================================
// Supervisor Allocation (Supervision Chart)
// ============================================================================

/**
 * One faculty member parsed from the college supervision workbook
 * ("Supervision Chart <year>"). Availability is stored separately so marks can
 * be edited in the workspace without re-importing the file.
 */
export interface SupervisionFaculty {
  id: string;
  /** Sr. No. printed in the workbook (stable display & export order). */
  srNo: number;
  name: string;
  /** Department code as printed, e.g. TE / IF / CO. */
  department: string;
}

/** Master import of the supervision workbook (both worksheets are parsed). */
export interface SupervisionDataset {
  id: string;
  /** Title row text from the source workbook, e.g. "<Institute> CT-1 Examination 2026 Supervision". */
  title: string;
  /** Availability column labels parsed from the workbook header (e.g. "21-Sep"). */
  dates: string[];
  /** Faculty master, grouped by department in workbook order. */
  departments: SupervisionDepartmentGroup[];
  /** facultyId -> { dateLabel -> available }. Absent = not available. */
  availability: Record<string, Record<string, boolean>>;
  sourceFileName: string;
  /** SHA-256 of the source file, used for duplicate-import detection. */
  fileHash: string;
  importedAt: string;
  updatedAt: string;
}

export interface SupervisionDepartmentGroup {
  department: string;
  faculties: SupervisionFaculty[];
}

/** What a faculty member is doing in one allocation. */
export type SupervisionAssignmentKind = 'room' | 'relief';

export interface SupervisionAssignment {
  id: string;
  facultyId: string;
  kind: SupervisionAssignmentKind;
  /** Present when kind === 'room'. */
  roomId?: string;
  roomName?: string;
  block?: string;
  blocks?: string[];
  room?: string;
  rooms?: string[];
}

/**
 * One immutable allocation version: who supervises where on an exam session's
 * date. Restoring/regenerating writes a new version (never mutates history).
 */
export interface SupervisionAllocation {
  id: string;
  datasetId: string;
  examSessionId: string;
  /** ISO date (YYYY-MM-DD) the allocation covers. */
  date: string;
  session: string;
  /** The workbook availability column label this allocation maps to. */
  dateLabel: string;
  assignments: SupervisionAssignment[];
  version: number;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
}

// ============================================================================
// Excel Import / Export
// ============================================================================

export interface ExcelColumnMapping {
  sourceColumn: string;
  targetField: StudentField;
  required: boolean;
  transform?: ColumnTransform;
  validation?: ColumnValidation;
}

export type StudentField =
  | 'registerNumber'
  | 'name'
  | 'className'
  | 'division'
  | 'subject'
  | 'department'
  | 'semester'
  | 'section'
  | 'email'
  | 'phone';

export interface ColumnTransform {
  type: 'trim' | 'uppercase' | 'lowercase' | 'capitalize' | 'regex_replace' | 'custom';
  params?: Record<string, string>;
}

export interface ColumnValidation {
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
}

export interface ExcelImportResult {
  success: boolean;
  datasetId?: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicates: DuplicateRecord[];
  errors: ImportError[];
  warnings: ImportWarning[];
}

export interface DuplicateRecord {
  registerNumber: string;
  existingId: string;
  newRowData: Record<string, string>;
  action: 'skip' | 'update' | 'create_new';
}

export interface ImportError {
  row: number;
  column: string;
  value: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface ImportWarning {
  row: number;
  column: string;
  value: string;
  message: string;
}

export interface WorksheetInfo {
  name: string;
  rowCount: number;
  columnCount: number;
  headers: string[];
  sampleData: Record<string, string>[];
}

// ============================================================================
// Authentication & Users
// ============================================================================

export type UserRole = 'admin' | 'staff';

export interface User {
  id: string;
  username: string;
  email: string;
  /** Required for new accounts; optional for legacy local records. */
  mobileNumber?: string;
  displayName: string;
  role: UserRole;
  /** PBKDF2 parameters and derived verifier — never the password itself. */
  passwordSalt?: string;
  passwordHash?: string;
  passwordIterations?: number;
  /** KDF used for the password verifier; absent on legacy records (PBKDF2-SHA256). */
  passwordKdf?: 'PBKDF2-SHA256' | 'PBKDF2-SHA512';
  /** Base64 salt for the per-user key-wrapping key (Supabase mode only). */
  keySalt?: string;
  /** Workspace data-encryption key wrapped under this user's password (base64). */
  wrappedKey?: string;
  /** Institution logo (data URL) stored on this account; applied at sign-in. */
  logoDataUrl?: string;
  /** User avatar (data URL) stored on this account; shown on the welcome page. */
  avatarUrl?: string;
  /** User-specific settings (institution name, logo, academic year, etc.) stored encrypted on Supabase. */
  settings?: AppSettings;
  /** TOTP secret (base32). Protected at rest. */
  totpSecret?: string;
  totpEnabled: boolean;
  /**
   * Last accepted TOTP time-step (RFC 6238 counter). Prevents a captured code
   * from being replayed within the clock-drift window.
   */
  lastTotpStep?: number;
  /** Hashed one-time recovery codes. */
  backupCodes: string[];
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
  isActive: boolean;
}

export interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  requires2FA: boolean;
}

export interface LoginCredentials {
  username: string;
  password: string;
  totpCode?: string;
  backupCode?: string;
}

export interface TOTPSetup {
  secret: string;
  qrCodeUrl: string;
  backupCodes: string[];
}

// ============================================================================
// Application Settings
// ============================================================================

/**
 * Workspace preferences.
 *
 * Every field here is consumed by the application; controls that did nothing
 * (theme, language, date/time formats, seat-label format, scheduled backups)
 * were removed rather than left as decorative settings. Backup/restore is a
 * manual, explicit action on the Settings → Data tab.
 */
export interface AppSettings {
  institutionName: string;
  /** Institute code shown beside the name on documents (e.g. "1234"). Optional. */
  institutionCode?: string;
  /**
   * Optional uploaded institute logo as a data URL. When unset, the UI uses a
   * neutral monogram so the application is usable by any institution.
   */
  institutionLogoDataUrl?: string;

  defaultAcademicYear: string;
  defaultSemester: number;
  /** Auto-lock the session after this many minutes of inactivity (0 = off). */
  autoLockMinutes: number;
  /** Require an authenticated session before showing exam data. */
  requireAuth: boolean;
  /** Block names selected for use across the app. null/undefined = all blocks. */
  selectedBlockNames?: string[] | null;
}

// ============================================================================
// Audit Logging
// ============================================================================

export type AuditAction =
  | 'login'
  | 'login_failed'
  | 'logout'
  | 'create'
  | 'update'
  | 'delete'
  | 'import'
  | 'generate'
  | 'finalize'
  | 'export'
  | 'backup'
  | 'restore'
  | 'lock'
  | 'unlock';

export interface AuditLog {
  id: string;
  userId: string;
  action: AuditAction | string;
  entityType: string;
  entityId: string;
  /** Sanitised — must never contain student PII. */
  metadata?: Record<string, unknown>;
  timestamp: string;
}

// ============================================================================
// Persistence & Storage
// ============================================================================

export interface StoredData<T> {
  data: T;
  version: number;
  updatedAt: string;
  checksum: string;
}

export interface DatabaseSchema {
  version: number;
  stores: StoreSchema[];
}

export interface StoreSchema {
  name: string;
  keyPath: string;
  indexes: IndexSchema[];
}

export interface IndexSchema {
  name: string;
  keyPath: string | string[];
  unique: boolean;
}

// ============================================================================
// Timetable
// ============================================================================

export interface TimetableEntry {
  id: string;
  date: string;
  time: string;
  courseCode: string;
  courseName: string;
}

export interface Timetable {
  id: string;
  title: string;
  department: string;
  semester: number;
  division: string;
  classLabel: string;
  termType: 'odd' | 'even';
  academicYear?: string;
  rows: TimetableEntry[];
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
}

export interface GateCopyTableRow {
  id: string;
  blockNo: string;
  courseYear: string;
  seatNo: string;
  total: string;
}

export interface GateCopyDataRow {
  id: string;
  date: string;
  fromTime: string;
  toTime: string;
  courseYear: string;
  seatNo?: string;
  total?: string;
  tableRows?: GateCopyTableRow[];
}

export interface GateCopyConfig {
  id: string;
  name: string;
  department: '' | 'IF' | 'CO' | 'TE';
  term?: 'WINTER' | 'SUMMER';
  studentsPerBench?: 1 | 2;
  courseYear?: string;
  block?: string;
  blocks?: string[];
  room?: string;
  rooms?: string[];
  date: string;
  fromTime: string;
  toTime: string;
  academicYear?: string;
  studentDatasetTemplateId?: string;
  dataRows?: GateCopyDataRow[];
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
}

// ============================================================================
// UI State
// ============================================================================

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  title: string;
  message?: string;
  duration?: number;
}

export interface ModalState<T = unknown> {
  isOpen: boolean;
  data: T | null;
  onClose: () => void;
  onConfirm?: (data: T) => void;
}

export interface TableColumn<T> {
  key: string;
  header: string;
  width?: string | number;
  align?: 'left' | 'center' | 'right';
  render?: (value: unknown, row: T) => React.ReactNode;
  sortable?: boolean;
}

export interface PaginationState {
  page: number;
  pageSize: number;
  total: number;
}

export interface SortState {
  field: string;
  direction: 'asc' | 'desc';
}

// ============================================================================
// Utility types
// ============================================================================

export type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P];
};

export type EntityId = string & { readonly __brand: unique symbol };

export function createEntityId(): EntityId {
  return crypto.randomUUID() as EntityId;
}

// Type guards
export function isStudent(obj: unknown): obj is Student {
  return (
    typeof obj === 'object' &&
    obj !== null &&
    'id' in obj &&
    'registerNumber' in obj &&
    'name' in obj &&
    'className' in obj
  );
}

export function isSeatingArrangement(obj: unknown): obj is SeatingArrangement {
  return (
    typeof obj === 'object' &&
    obj !== null &&
    'id' in obj &&
    'examSessionId' in obj &&
    'version' in obj &&
    'seaters' in obj &&
    Array.isArray((obj as SeatingArrangement).seaters)
  );
}
