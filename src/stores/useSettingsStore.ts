import { create } from 'zustand';
import type { AppSettings } from '@/types';
import { getSettings, resetDatabase, updateSettings } from '@/services/db';
import { defaultSettings } from '@/services/db/schema';
import { getSupabase } from '@/services/supabase';
import { getUserSettings, updateUserSettings } from '@/services/supabaseUsers';
import { toErrorMessage } from '@/utils/errors';

interface SettingsState {
  settings: AppSettings;
  loaded: boolean;
  loading: boolean;
  error: string | null;
  /** The signed-in user whose settings are loaded (server-side). */
  currentUserId: string | null;
  load: () => Promise<void>;
  update: (patch: Partial<AppSettings>) => Promise<void>;
  loadUserSettings: (userId: string) => Promise<void>;
  clearUserSettings: () => void;
  resetLocalData: () => Promise<void>;
}

function useSupabase(): boolean {
  return Boolean(getSupabase());
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: { ...defaultSettings },
  loaded: false,
  loading: false,
  error: null,
  currentUserId: null,

  async load() {
    set({ loading: true, error: null });
    try {
      const userId = get().currentUserId;
      if (userId && useSupabase()) {
        const settings = await getUserSettings(userId);
        set({ settings: settings ?? { ...defaultSettings }, loaded: true, loading: false });
      } else {
        const settings = await getSettings();
        set({ settings, loaded: true, loading: false });
      }
    } catch (error) {
      set({ error: toErrorMessage(error), loading: false });
    }
  },

  async loadUserSettings(userId: string) {
    set({ loading: true, error: null, currentUserId: userId });
    try {
      if (useSupabase()) {
        const settings = await getUserSettings(userId);
        set({ settings: settings ?? { ...defaultSettings }, loaded: true, loading: false });
      } else {
        const settings = await getSettings();
        set({ settings, loaded: true, loading: false });
      }
    } catch (error) {
      set({ error: toErrorMessage(error), loading: false });
    }
  },

  clearUserSettings() {
    set({ currentUserId: null, settings: { ...defaultSettings }, loaded: false });
  },

  async update(patch) {
    const userId = get().currentUserId;
    let updated: AppSettings;
    if (userId && useSupabase()) {
      updated = await updateUserSettings(userId, patch);
    } else {
      updated = await updateSettings(patch);
    }
    set({ settings: updated });
  },

  async resetLocalData() {
    await resetDatabase();
    set({ currentUserId: null });
    await get().load();
  },
}));
