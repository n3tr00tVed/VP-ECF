/**
 * Database schema definition for the Exam Cell workspace.

 *
 * The schema is versioned and upgrades are idempotent so that stores and
 * indexes can be added safely.
 */

import type { DatabaseSchema, StoreSchema } from '@/types';

export const DB_NAME = 'exam-cell-management';
export const DB_VERSION = 4;

export const STORES = {
  USERS: 'users',
  BLOCKS: 'blocks',
  ROOMS: 'rooms',
  STUDENT_DATASETS: 'studentDatasets',
  STUDENTS: 'students',
  QUESTION_BANK: 'questionBank',
  EXAM_SESSIONS: 'examSessions',
  SEATING_ARRANGEMENTS: 'seatingArrangements',
  SEATING_VERSIONS: 'seatingVersions',
  SUPERVISION_DATASETS: 'supervisionDatasets',
  SUPERVISION_ALLOCATIONS: 'supervisionAllocations',
  DOCUMENTS: 'documents',
  TEMPLATES: 'templates',
  SETTINGS: 'settings',
  AUDIT_LOGS: 'auditLogs',
  TIMETABLES: 'timetables',
  GATE_COPY_CONFIGS: 'gateCopyConfigs',
} as const;

export type StoreName = (typeof STORES)[keyof typeof STORES];

export const storeSchemas: StoreSchema[] = [
  {
    name: STORES.USERS,
    keyPath: 'id',
    indexes: [
      { name: 'username', keyPath: 'username', unique: true },
      { name: 'email', keyPath: 'email', unique: true },
      { name: 'role', keyPath: 'role', unique: false },
      { name: 'isActive', keyPath: 'isActive', unique: false },
    ],
  },
  {
    name: STORES.BLOCKS,
    keyPath: 'id',
    indexes: [{ name: 'name', keyPath: 'name', unique: true }],
  },
  {
    name: STORES.ROOMS,
    keyPath: 'id',
    indexes: [
      { name: 'name', keyPath: 'name', unique: true },
      { name: 'block', keyPath: 'block', unique: false },
      { name: 'isActive', keyPath: 'isActive', unique: false },
      { name: 'capacity', keyPath: 'capacity', unique: false },
    ],
  },
  {
    name: STORES.STUDENT_DATASETS,
    keyPath: 'id',
    indexes: [
      { name: 'academicYear', keyPath: 'academicYear', unique: false },
      { name: 'semester', keyPath: 'semester', unique: false },
      { name: 'fileHash', keyPath: 'fileHash', unique: false },
      { name: 'uploadedAt', keyPath: 'uploadedAt', unique: false },
    ],
  },
  {
    name: STORES.STUDENTS,
    keyPath: 'id',
    indexes: [
      { name: 'datasetId', keyPath: 'datasetId', unique: false },
      { name: 'registerNumber', keyPath: 'registerNumber', unique: false },
      { name: 'className', keyPath: 'className', unique: false },
      { name: 'department', keyPath: 'department', unique: false },
      { name: 'semester', keyPath: 'semester', unique: false },
      { name: 'section', keyPath: 'section', unique: false },
      { name: 'name', keyPath: 'name', unique: false },
      { name: 'datasetId_registerNumber', keyPath: ['datasetId', 'registerNumber'], unique: true },
    ],
  },
  {
    name: STORES.QUESTION_BANK,
    keyPath: 'id',
    indexes: [
      { name: 'subject', keyPath: 'subject', unique: false },
      { name: 'className', keyPath: 'className', unique: false },
      { name: 'type', keyPath: 'type', unique: false },
      { name: 'difficulty', keyPath: 'difficulty', unique: false },
      { name: 'updatedAt', keyPath: 'updatedAt', unique: false },
    ],
  },
  {
    name: STORES.EXAM_SESSIONS,
    keyPath: 'id',
    indexes: [
      { name: 'academicYear', keyPath: 'academicYear', unique: false },
      { name: 'semester', keyPath: 'semester', unique: false },
      { name: 'date', keyPath: 'date', unique: false },
      { name: 'datasetId', keyPath: 'datasetId', unique: false },
      { name: 'status', keyPath: 'status', unique: false },
    ],
  },
  {
    name: STORES.SEATING_ARRANGEMENTS,
    keyPath: 'id',
    indexes: [
      { name: 'examSessionId', keyPath: 'examSessionId', unique: false },
      { name: 'version', keyPath: 'version', unique: false },
      { name: 'generatedAt', keyPath: 'generatedAt', unique: false },
      { name: 'examSessionId_version', keyPath: ['examSessionId', 'version'], unique: true },
    ],
  },
  {
    name: STORES.SEATING_VERSIONS,
    keyPath: 'id',
    indexes: [
      { name: 'arrangementId', keyPath: 'arrangementId', unique: false },
      { name: 'version', keyPath: 'version', unique: false },
      { name: 'changedAt', keyPath: 'changedAt', unique: false },
      { name: 'arrangementId_version', keyPath: ['arrangementId', 'version'], unique: true },
    ],
  },
  {
    name: STORES.SUPERVISION_DATASETS,
    keyPath: 'id',
    indexes: [
      { name: 'importedAt', keyPath: 'importedAt', unique: false },
      { name: 'fileHash', keyPath: 'fileHash', unique: false },
    ],
  },
  {
    name: STORES.SUPERVISION_ALLOCATIONS,
    keyPath: 'id',
    indexes: [
      { name: 'datasetId', keyPath: 'datasetId', unique: false },
      { name: 'examSessionId', keyPath: 'examSessionId', unique: false },
      { name: 'date', keyPath: 'date', unique: false },
      { name: 'datasetId_examSessionId', keyPath: ['datasetId', 'examSessionId'], unique: false },
    ],
  },
  {
    name: STORES.DOCUMENTS,
    keyPath: 'id',
    indexes: [
      { name: 'examSessionId', keyPath: 'examSessionId', unique: false },
      { name: 'arrangementId', keyPath: 'arrangementId', unique: false },
      { name: 'type', keyPath: 'type', unique: false },
      { name: 'status', keyPath: 'status', unique: false },
      { name: 'generatedAt', keyPath: 'generatedAt', unique: false },
    ],
  },
  {
    name: STORES.TEMPLATES,
    keyPath: 'id',
    indexes: [
      { name: 'type', keyPath: 'type', unique: false },
      { name: 'isDefault', keyPath: 'isDefault', unique: false },
      { name: 'isActive', keyPath: 'isActive', unique: false },
    ],
  },
  {
    name: STORES.SETTINGS,
    keyPath: 'id',
    indexes: [{ name: 'key', keyPath: 'key', unique: true }],
  },
  {
    name: STORES.AUDIT_LOGS,
    keyPath: 'id',
    indexes: [
      { name: 'userId', keyPath: 'userId', unique: false },
      { name: 'action', keyPath: 'action', unique: false },
      { name: 'entityType', keyPath: 'entityType', unique: false },
      { name: 'entityId', keyPath: 'entityId', unique: false },
      { name: 'timestamp', keyPath: 'timestamp', unique: false },
    ],
  },
  {
    name: STORES.TIMETABLES,
    keyPath: 'id',
    indexes: [
      { name: 'department', keyPath: 'department', unique: false },
      { name: 'semester', keyPath: 'semester', unique: false },
      { name: 'division', keyPath: 'division', unique: false },
      { name: 'updatedAt', keyPath: 'updatedAt', unique: false },
    ],
  },
  {
    name: STORES.GATE_COPY_CONFIGS,
    keyPath: 'id',
    indexes: [
      { name: 'department', keyPath: 'department', unique: false },
      { name: 'updatedAt', keyPath: 'updatedAt', unique: false },
    ],
  },
];

export const databaseSchema: DatabaseSchema = {
  version: DB_VERSION,
  stores: storeSchemas,
};

/** Migration hooks (legacy; no IndexedDB in use). */
export const migrations: Record<number, (db: unknown) => void> = {};

export const SETTINGS_ID = 'global';

export const defaultSettings = {
  institutionName: 'Vidyalankar Polytechnic',
  institutionCode: '',
  institutionLogoDataUrl: '',
  defaultAcademicYear: '2024-2025',
  defaultSemester: 1,
  autoLockMinutes: 15,
  requireAuth: true,
  selectedBlockNames: null as string[] | null,
};
