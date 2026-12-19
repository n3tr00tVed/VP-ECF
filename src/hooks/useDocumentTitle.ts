import { useEffect } from 'react';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { institutionDisplayName } from '@/utils/institution';

/**
 * Keeps `document.title` in sync with the current screen and the configured
 * institution, without a rebuild per institute.
 *
 * Pass the screen name (for example "Seating chart"). The institution name is
 * appended automatically; pass `includeInstitution = false` for standalone
 * screens such as the public landing page.
 */
export function useDocumentTitle(title: string, includeInstitution = true): void {
  const institutionName = useSettingsStore(state => state.settings.institutionName);

  useEffect(() => {
    const institution = institutionDisplayName(institutionName);
    document.title = includeInstitution ? `${title} · ${institution}` : title;
  }, [title, institutionName, includeInstitution]);
}
