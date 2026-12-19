/**
 * Runtime brand-color theming derived from the institution logo.
 *
 * Extracts a dominant color from the logo image and maps it onto the
 * `--primary-*` CSS variables (RGB triplets) used by Tailwind. When no logo is
 * set, the default emerald green palette is restored.
 */

type RGB = { r: number; g: number; b: number };
type HSL = { h: number; s: number; l: number };

const DEFAULT_PRIMARY: Record<string, string> = {
  '50': '236 253 245',
  '100': '209 250 229',
  '200': '167 243 208',
  '300': '110 231 183',
  '400': '52 211 153',
  '500': '16 185 129',
  '600': '5 150 105',
  '700': '4 120 87',
  '800': '6 95 70',
  '900': '6 78 59',
  '950': '2 44 34',
};

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function rgbToHsl({ r, g, b }: RGB): HSL {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: h * 60, s, l };
}

function hslToRgb({ h, s, l }: HSL): RGB {
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hk = h / 360;
  const t = [hk + 1 / 3, hk, hk - 1 / 3].map(v => {
    let x = v;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  });
  return { r: Math.round(t[0] * 255), g: Math.round(t[1] * 255), b: Math.round(t[2] * 255) };
}

function mix(a: RGB, b: RGB, weight: number): RGB {
  const w = clamp(weight, 0, 1);
  return {
    r: Math.round(a.r * (1 - w) + b.r * w),
    g: Math.round(a.g * (1 - w) + b.g * w),
    b: Math.round(a.b * (1 - w) + b.b * w),
  };
}

function toTriplet({ r, g, b }: RGB): string {
  return `${r} ${g} ${b}`;
}

function vividBase(base: RGB): RGB {
  const hsl = rgbToHsl(base);
  return hslToRgb({
    h: hsl.h,
    s: clamp(Math.max(hsl.s, 0.45), 0.45, 0.92),
    l: clamp(hsl.l, 0.32, 0.52),
  });
}

function buildPalette(base: RGB): Record<string, string> {
  const white: RGB = { r: 255, g: 255, b: 255 };
  const black: RGB = { r: 12, g: 10, b: 20 };
  // Ensure the base is vivid enough to work as a brand color.
  const vivid = vividBase(base);
  return {
    '50': toTriplet(mix(vivid, white, 0.96)),
    '100': toTriplet(mix(vivid, white, 0.92)),
    '200': toTriplet(mix(vivid, white, 0.84)),
    '300': toTriplet(mix(vivid, white, 0.72)),
    '400': toTriplet(mix(vivid, white, 0.52)),
    '500': toTriplet(mix(vivid, white, 0.32)),
    '600': toTriplet(vivid),
    '700': toTriplet(mix(vivid, black, 0.12)),
    '800': toTriplet(mix(vivid, black, 0.26)),
    '900': toTriplet(mix(vivid, black, 0.38)),
    '950': toTriplet(mix(vivid, black, 0.56)),
  };
}

function buildSidebarPalette(base: RGB): Record<string, string> {
  const black: RGB = { r: 10, g: 10, b: 14 };
  const hsl = rgbToHsl(base);
  // Contrast of the logo: rotate hue to the complementary side, keep it dark.
  const contrastHue = (hsl.h + 180) % 360;
  const accent = hslToRgb({
    h: contrastHue,
    s: clamp(Math.max(hsl.s, 0.35), 0.35, 0.75),
    l: 0.52,
  });
  const deep = hslToRgb({
    h: contrastHue,
    s: clamp(Math.max(hsl.s, 0.25), 0.25, 0.55),
    l: 0.18,
  });
  return {
    '500': toTriplet(accent),
    '800': toTriplet(mix(deep, black, 0.15)),
    '900': toTriplet(mix(deep, black, 0.35)),
    '950': toTriplet(mix(deep, black, 0.55)),
  };
}

async function extractDominantColor(dataUrl: string): Promise<RGB | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      try {
        const size = 48;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;
        let best: { color: RGB; score: number } | null = null;
        for (let i = 0; i < data.length; i += 4) {
          const alpha = data[i + 3];
          if (alpha < 128) continue;
          const rr = data[i];
          const gg = data[i + 1];
          const bb = data[i + 2];
          const hsl = rgbToHsl({ r: rr, g: gg, b: bb });
          // Ignore near-white/near-black/very low-saturation pixels.
          if (hsl.l > 0.92 || hsl.l < 0.08 || hsl.s < 0.18) continue;
          const score = hsl.s * (1 - Math.abs(hsl.l - 0.45));
          if (!best || score > best.score) best = { color: { r: rr, g: gg, b: bb }, score };
          r += rr;
          g += gg;
          b += bb;
          count += 1;
        }
        // Prefer the most "brand-like" vivid pixel; fall back to average.
        if (best) return resolve(best.color);
        if (count > 0) return resolve({ r: Math.round(r / count), g: Math.round(g / count), b: Math.round(b / count) });
        resolve(null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.decoding = 'async';
    img.src = dataUrl;
  });
}

const DEFAULT_SIDEBAR: Record<string, string> = {
  '500': '16 185 129',
  '800': '6 95 70',
  '900': '6 78 59',
  '950': '2 44 34',
};

export function applyPrimaryPalette(palette: Record<string, string>): void {
  const root = document.documentElement;
  for (const [shade, value] of Object.entries(palette)) {
    root.style.setProperty(`--primary-${shade}`, value);
  }
}

export function applySidebarPalette(palette: Record<string, string>): void {
  const root = document.documentElement;
  for (const [shade, value] of Object.entries(palette)) {
    root.style.setProperty(`--sidebar-${shade}`, value);
  }
}

export function resetBrandColor(): void {
  applyPrimaryPalette(DEFAULT_PRIMARY);
  applySidebarPalette(DEFAULT_SIDEBAR);
}

export async function applyBrandColorFromLogo(dataUrl: string): Promise<void> {
  const color = await extractDominantColor(dataUrl);
  if (!color) {
    resetBrandColor();
    return;
  }
  applyPrimaryPalette(buildPalette(color));
  applySidebarPalette(buildSidebarPalette(color));
}
