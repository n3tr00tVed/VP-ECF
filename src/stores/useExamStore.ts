import { create } from 'zustand';
import type { ExamSession } from '@/types';
import { listExamSessions } from '@/services/repositories/exams';
import { toErrorMessage } from '@/utils/errors';

const SELECTED_KEY = 'exam-cell:selected-exam';

interface ExamState {
  exams: ExamSession[];
  selectedExamId: string | null;
  loading: boolean;
  error: string | null;
  load: () => Promise<void>;
  select: (examId: string | null) => void;
  selected: () => ExamSession | undefined;
}

function readStoredSelection(): string | null {
  try {
    return localStorage.getItem(SELECTED_KEY);
  } catch {
    return null;
  }
}

export const useExamStore = create<ExamState>((set, get) => ({
  exams: [],
  selectedExamId: readStoredSelection(),
  loading: false,
  error: null,

  async load() {
    set({ loading: true, error: null });
    try {
      const exams = await listExamSessions();
      // Keep the current selection only while it still exists.
      const validSelection = exams.some((exam) => exam.id === get().selectedExamId)
        ? get().selectedExamId
        : (exams[0]?.id ?? null);
      persistSelection(validSelection);
      set({ exams, selectedExamId: validSelection, loading: false });
    } catch (error) {
      set({ error: toErrorMessage(error), loading: false });
    }
  },

  select(examId) {
    persistSelection(examId);
    set({ selectedExamId: examId });
  },

  selected() {
    const { exams, selectedExamId } = get();
    return exams.find((exam) => exam.id === selectedExamId);
  },
}));

function persistSelection(examId: string | null): void {
  try {
    if (examId) localStorage.setItem(SELECTED_KEY, examId);
    else localStorage.removeItem(SELECTED_KEY);
  } catch {
    // Storage may be unavailable (private mode); selection then lives in memory.
  }
}
