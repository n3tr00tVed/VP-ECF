import { useSettingsStore } from '@/stores/useSettingsStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { institutionDisplayName } from '@/utils/institution';
import { cn } from '@/utils/cn';
import vpLogo from '@/assets/vp_logo.png';

type LogoSize = 'xs' | 'sm' | 'md' | 'lg';

const SIZES: Record<LogoSize, { image: string; vp: string }> = {
  xs: {
    image: 'h-auto max-h-7 max-w-20 object-contain shrink-0',
    vp: 'h-5 w-auto max-w-20 object-contain shrink-0',
  },
  sm: {
    /*
     * Aspect-ratio-preserving, sidebar-sized box: the logo keeps its
     * proportions, stays centred and fits the rail, instead of being
     * squashed into a square. `max-w-28` bounds wide logos in the 15rem
     * sidebar.
     */
    image: 'h-auto max-h-10 max-w-28 object-contain shrink-0',
    vp: 'h-8 w-auto max-w-28 object-contain shrink-0',
  },
  md: {
    image: 'h-12 w-auto max-w-full object-contain',
    vp: 'h-10 w-auto max-w-full object-contain',
  },
  lg: {
    image: 'h-auto w-64 max-w-[82%] object-contain sm:w-72',
    vp: 'h-14 w-auto max-w-[70%] object-contain sm:h-16',
  },
};

/**
 * The configured institute logo, or the VP logo product mark until one is
 * uploaded. The product mark is only a fallback: once a logo is set, the VP
 * logo is no longer rendered anywhere in the workspace.
 */
export function InstitutionLogo({
  size = 'md',
  decorative = false,
  src,
}: {
  size?: LogoSize;
  /** Omit the accessible name when the logo sits beside the institution text. */
  decorative?: boolean;
  /** Optional override (e.g. a just-selected preview) shown instead of the stored logo. */
  src?: string;
}) {
  const name = useSettingsStore(state => state.settings.institutionName);
  const logo = useSettingsStore(state => state.settings.institutionLogoDataUrl);
  const isAuthenticated = useAuthStore(state => state.isAuthenticated);
  const classes = SIZES[size];
  // Public pages keep default VP branding; custom logo shows only when authenticated.
  // An explicit `src` override (including empty string) takes precedence for previews.
  const customLogo = (src !== undefined ? src : isAuthenticated ? logo : undefined)?.trim();

  if (customLogo) {
    return (
      <img
        src={customLogo}
        alt={decorative ? '' : `${institutionDisplayName(name)} logo`}
        aria-hidden={decorative || undefined}
        className={cn(classes.image, 'mx-auto block bg-transparent')}
        loading="lazy"
        decoding="async"
      />
    );
  }

  return (
    <img
      src={vpLogo}
      alt={decorative ? '' : 'VP logo'}
      aria-hidden={decorative || undefined}
      className={cn(classes.vp, 'mx-auto block bg-transparent')}
      loading="lazy"
      decoding="async"
    />
  );
}
