export type FontCategory = 'display' | 'serif' | 'sans' | 'tech' | 'editorial';

export interface FontCatalogEntry {
  family: string;
  label: string;
  category: FontCategory;
  weights: readonly number[];
  googleSpec: string;
  turkishSafe: boolean;
  previewSample: string;
}

/**
 * Turkish-safe (Ç, Ğ, İ, Ö, Ş, Ü) rare display & editorial fonts for OtoResim logos,
 * YouTube thumbnails, and hybrid AI compositions.
 */
export const RARE_DISPLAY_FONTS: readonly FontCatalogEntry[] = [
  {
    family: 'Cinzel Decorative',
    label: 'Cinzel Decorative (Klasik / Arma)',
    category: 'display',
    weights: [400, 700, 900],
    googleSpec: 'Cinzel+Decorative:wght@400;700;900',
    turkishSafe: true,
    previewSample: 'ŞAMPİYON ARMA',
  },
  {
    family: 'Marcellus',
    label: 'Marcellus (Zarif Serif)',
    category: 'serif',
    weights: [400],
    googleSpec: 'Marcellus',
    turkishSafe: true,
    previewSample: 'KÜLTÜR & SANAT',
  },
  {
    family: 'Unbounded',
    label: 'Unbounded (Modern Geniş)',
    category: 'display',
    weights: [400, 600, 700, 800],
    googleSpec: 'Unbounded:wght@400;600;700;800',
    turkishSafe: true,
    previewSample: 'YENİ ÇAĞ',
  },
  {
    family: 'Syne',
    label: 'Syne (Sanatsal Display)',
    category: 'display',
    weights: [500, 700, 800],
    googleSpec: 'Syne:wght@500;700;800',
    turkishSafe: true,
    previewSample: 'ÖZGÜN TASARIM',
  },
  {
    family: 'Bricolage Grotesque',
    label: 'Bricolage Grotesque (Karakterli Sans)',
    category: 'sans',
    weights: [400, 600, 700, 800],
    googleSpec: 'Bricolage+Grotesque:wght@400;600;700;800',
    turkishSafe: true,
    previewSample: 'GÜÇLÜ BAŞLIK',
  },
  {
    family: 'Chakra Petch',
    label: 'Chakra Petch (Siber / Espor)',
    category: 'tech',
    weights: [400, 600, 700],
    googleSpec: 'Chakra+Petch:wght@400;600;700',
    turkishSafe: true,
    previewSample: 'SİBER GÜÇ 2099',
  },
  {
    family: 'Fraunces',
    label: 'Fraunces (Editoryal Serif)',
    category: 'editorial',
    weights: [400, 600, 700, 900],
    googleSpec: 'Fraunces:opsz,wght@9..144,400;9..144,600;9..144,700;9..144,900',
    turkishSafe: true,
    previewSample: 'BÜYÜK HİKÂYE',
  },
  {
    family: 'Philosopher',
    label: 'Philosopher (Mitolojik / Masalsı)',
    category: 'serif',
    weights: [400, 700],
    googleSpec: 'Philosopher:wght@400;700',
    turkishSafe: true,
    previewSample: 'GİZEMLİ ÇAĞ',
  },
  {
    family: 'Cormorant Garamond',
    label: 'Cormorant Garamond (Lüks Serif)',
    category: 'serif',
    weights: [400, 600, 700],
    googleSpec: 'Cormorant+Garamond:wght@400;600;700',
    turkishSafe: true,
    previewSample: 'ATÖLYE İMZASI',
  },
  {
    family: 'Audiowide',
    label: 'Audiowide (Fütüristik Tekno)',
    category: 'tech',
    weights: [400],
    googleSpec: 'Audiowide',
    turkishSafe: true,
    previewSample: 'NEON STÜDYO',
  },
  {
    family: 'Playfair Display',
    label: 'Playfair Display (Dergi Başlığı)',
    category: 'editorial',
    weights: [400, 700, 900],
    googleSpec: 'Playfair+Display:wght@400;700;900',
    turkishSafe: true,
    previewSample: 'ÖZEL SAYI',
  },
  {
    family: 'Inter',
    label: 'Inter (Standart Sans)',
    category: 'sans',
    weights: [400, 600, 700, 800],
    googleSpec: 'Inter:wght@400;600;700;800',
    turkishSafe: true,
    previewSample: 'TEMİZ ARAYÜZ',
  },
] as const;

export const FONT_CATALOG = RARE_DISPLAY_FONTS;

const loadedFontFamilies = new Set<string>();

export function findFontEntry(family: string): FontCatalogEntry | undefined {
  const normalized = family.trim().toLowerCase();
  return RARE_DISPLAY_FONTS.find((entry) => entry.family.toLowerCase() === normalized);
}

export function buildGoogleFontHref(entryOrFamily: FontCatalogEntry | string): string {
  const entry = typeof entryOrFamily === 'string' ? findFontEntry(entryOrFamily) : entryOrFamily;
  const spec =
    entry?.googleSpec ??
    encodeURIComponent(typeof entryOrFamily === 'string' ? entryOrFamily.trim() : 'Inter').replace(
      /%20/g,
      '+',
    );
  return `https://fonts.googleapis.com/css2?family=${spec}&subset=latin,latin-ext&display=swap`;
}

/**
 * Dynamically injects a Google Fonts stylesheet `<link>` once per font family and
 * hints `document.fonts.load` so Skia/Canvas2D text layers can render the glyph immediately.
 * Safe in headless/jsdom environments.
 */
export async function loadGoogleFont(family: string): Promise<boolean> {
  const trimmed = family.trim();
  if (!trimmed) {
    return false;
  }

  if (typeof document === 'undefined' || !document.head) {
    return false;
  }

  const key = trimmed.toLowerCase();
  if (!loadedFontFamilies.has(key)) {
    const existing = document.head.querySelector(`link[data-otoresim-font="${CSS.escape ? CSS.escape(key) : key}"]`);
    if (!existing) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = buildGoogleFontHref(trimmed);
      link.setAttribute('data-otoresim-font', key);
      document.head.appendChild(link);
    }
    loadedFontFamilies.add(key);
  }

  try {
    if (typeof document.fonts?.load === 'function') {
      await document.fonts.load(`700 24px "${trimmed}"`);
    }
  } catch {
    // Headless or offline fallback; stylesheet remains registered
  }

  return true;
}

export async function preloadRareFonts(
  families: readonly string[] = RARE_DISPLAY_FONTS.map((item) => item.family),
): Promise<void> {
  await Promise.all(families.map((family) => loadGoogleFont(family)));
}
