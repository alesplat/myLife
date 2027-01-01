import type { SectionColorKey } from './types';

export interface SectionPalette {
  key: SectionColorKey;
  label: string;
  dot: string;
  light: {
    primary: string;
    container: string;
    onContainer: string;
    subtle: string;
  };
  dark: {
    primary: string;
    container: string;
    onContainer: string;
    subtle: string;
  };
}

export const SECTION_PALETTES: Record<SectionColorKey, SectionPalette> = {
  sage: {
    key: 'sage',
    label: 'Salvia',
    dot: '#5A8570',
    light: {
      primary: '#3E6A58',
      container: '#D3E6D8',
      onContainer: '#153326',
      subtle: '#EAF3EC',
    },
    dark: {
      primary: '#98C7B1',
      container: '#264236',
      onContainer: '#D6EFE2',
      subtle: '#1E2D26',
    },
  },
  blue: {
    key: 'blue',
    label: 'Blu polvere',
    dot: '#5B7C9D',
    light: {
      primary: '#416487',
      container: '#D4E3F3',
      onContainer: '#142A40',
      subtle: '#EAF1F9',
    },
    dark: {
      primary: '#9EC2E6',
      container: '#26394D',
      onContainer: '#D8E9FA',
      subtle: '#1E2935',
    },
  },
  terracotta: {
    key: 'terracotta',
    label: 'Terracotta',
    dot: '#B5745A',
    light: {
      primary: '#94563E',
      container: '#F2DDD3',
      onContainer: '#3D1E13',
      subtle: '#FAF0EB',
    },
    dark: {
      primary: '#E5B09B',
      container: '#4B2D22',
      onContainer: '#F9E4DB',
      subtle: '#32221C',
    },
  },
  lavender: {
    key: 'lavender',
    label: 'Lavanda',
    dot: '#8474A8',
    light: {
      primary: '#66578B',
      container: '#E5DEF5',
      onContainer: '#261C3E',
      subtle: '#F3F0FA',
    },
    dark: {
      primary: '#C5B8E8',
      container: '#372E4E',
      onContainer: '#ECE6FA',
      subtle: '#262134',
    },
  },
  ochre: {
    key: 'ochre',
    label: 'Ocra',
    dot: '#A88A48',
    light: {
      primary: '#876B2E',
      container: '#F1E6C8',
      onContainer: '#36280B',
      subtle: '#FAF5E7',
    },
    dark: {
      primary: '#DFC78B',
      container: '#46391C',
      onContainer: '#F7EED7',
      subtle: '#2E2819',
    },
  },
  rose: {
    key: 'rose',
    label: 'Rosa antico',
    dot: '#A86D7C',
    light: {
      primary: '#8C5060',
      container: '#F2DCE2',
      onContainer: '#3B1822',
      subtle: '#FAF0F2',
    },
    dark: {
      primary: '#E2AEBC',
      container: '#4A2932',
      onContainer: '#F9E4E9',
      subtle: '#312025',
    },
  },
  teal: {
    key: 'teal',
    label: 'Ottanio',
    dot: '#3D8B8E',
    light: {
      primary: '#2B6E70',
      container: '#CBE8E8',
      onContainer: '#0F3233',
      subtle: '#E6F4F4',
    },
    dark: {
      primary: '#8ACBCE',
      container: '#1F4244',
      onContainer: '#D2F2F2',
      subtle: '#1A2E2F',
    },
  },
  coral: {
    key: 'coral',
    label: 'Corallo',
    dot: '#D46A5E',
    light: {
      primary: '#B24D42',
      container: '#FADBD7',
      onContainer: '#461813',
      subtle: '#FDF0EE',
    },
    dark: {
      primary: '#F2A49B',
      container: '#522722',
      onContainer: '#FDE4E1',
      subtle: '#36201D',
    },
  },
  amber: {
    key: 'amber',
    label: 'Ambra',
    dot: '#C97B36',
    light: {
      primary: '#A35D1E',
      container: '#F8E2CC',
      onContainer: '#3E2006',
      subtle: '#FCF3EA',
    },
    dark: {
      primary: '#EDB682',
      container: '#4F3116',
      onContainer: '#FBE8D6',
      subtle: '#332417',
    },
  },
  indigo: {
    key: 'indigo',
    label: 'Indaco',
    dot: '#5865B5',
    light: {
      primary: '#404D99',
      container: '#DCE0F8',
      onContainer: '#171E47',
      subtle: '#EEF0FC',
    },
    dark: {
      primary: '#A6B0EC',
      container: '#293059',
      onContainer: '#E2E6FC',
      subtle: '#20243C',
    },
  },
  emerald: {
    key: 'emerald',
    label: 'Smeraldo',
    dot: '#3F9668',
    light: {
      primary: '#29754E',
      container: '#CDECD9',
      onContainer: '#0E3320',
      subtle: '#E8F7EE',
    },
    dark: {
      primary: '#89D4AA',
      container: '#1E4630',
      onContainer: '#D4F5E2',
      subtle: '#192F23',
    },
  },
  plum: {
    key: 'plum',
    label: 'Prugna',
    dot: '#9E5C8B',
    light: {
      primary: '#7E406C',
      container: '#F0D9E9',
      onContainer: '#38142E',
      subtle: '#F9EEF6',
    },
    dark: {
      primary: '#DBA2CA',
      container: '#4A253F',
      onContainer: '#F7E3F1',
      subtle: '#311E2B',
    },
  },
  slate: {
    key: 'slate',
    label: 'Ardesia',
    dot: '#667582',
    light: {
      primary: '#4B5A66',
      container: '#DCE3E8',
      onContainer: '#1C252C',
      subtle: '#EEF2F5',
    },
    dark: {
      primary: '#A9B8C4',
      container: '#2E373F',
      onContainer: '#E3EAF0',
      subtle: '#22282D',
    },
  },
  sky: {
    key: 'sky',
    label: 'Cielo',
    dot: '#438CC2',
    light: {
      primary: '#2B6EA0',
      container: '#CFE6F7',
      onContainer: '#0F2D45',
      subtle: '#E9F4FC',
    },
    dark: {
      primary: '#8EC5EE',
      container: '#1F3E57',
      onContainer: '#D8EEFC',
      subtle: '#1A2B3A',
    },
  },
  crimson: {
    key: 'crimson',
    label: 'Cremisi',
    dot: '#C24153',
    light: {
      primary: '#9F293B',
      container: '#F9D6DC',
      onContainer: '#400E16',
      subtle: '#FDEEEF',
    },
    dark: {
      primary: '#F298A5',
      container: '#521E27',
      onContainer: '#FDE2E6',
      subtle: '#351B20',
    },
  },
  berry: {
    key: 'berry',
    label: 'Lampone',
    dot: '#C44B8A',
    light: {
      primary: '#9E2F6A',
      container: '#F9D6E9',
      onContainer: '#3F0E29',
      subtle: '#FDEEF6',
    },
    dark: {
      primary: '#F09DC8',
      container: '#521E3A',
      onContainer: '#FDE2F1',
      subtle: '#351B29',
    },
  },
  violet: {
    key: 'violet',
    label: 'Viola',
    dot: '#8B5CF6',
    light: {
      primary: '#6B3FD1',
      container: '#E8DDFF',
      onContainer: '#261157',
      subtle: '#F4EFFF',
    },
    dark: {
      primary: '#C4AEFF',
      container: '#3B266B',
      onContainer: '#EEE6FF',
      subtle: '#281F3D',
    },
  },
  cobalt: {
    key: 'cobalt',
    label: 'Cobalto',
    dot: '#3B6FD8',
    light: {
      primary: '#2654B5',
      container: '#D4E2FC',
      onContainer: '#0E224F',
      subtle: '#ECF2FE',
    },
    dark: {
      primary: '#96B8FA',
      container: '#1D3466',
      onContainer: '#DCE8FE',
      subtle: '#1A253D',
    },
  },
  cyan: {
    key: 'cyan',
    label: 'Turchese',
    dot: '#1E9AB0',
    light: {
      primary: '#117A8D',
      container: '#C7EEF5',
      onContainer: '#08323B',
      subtle: '#E6F7FA',
    },
    dark: {
      primary: '#7CD5E6',
      container: '#15444E',
      onContainer: '#D1F4FA',
      subtle: '#162D33',
    },
  },
  mint: {
    key: 'mint',
    label: 'Menta',
    dot: '#48A886',
    light: {
      primary: '#2E8566',
      container: '#CEF0E3',
      onContainer: '#0E3628',
      subtle: '#E9F8F2',
    },
    dark: {
      primary: '#8CDCB9',
      container: '#1D4939',
      onContainer: '#D6F7EA',
      subtle: '#193128',
    },
  },
  olive: {
    key: 'olive',
    label: 'Oliva',
    dot: '#7C8F42',
    light: {
      primary: '#5E6F29',
      container: '#E3EBCA',
      onContainer: '#262F0D',
      subtle: '#F2F6E7',
    },
    dark: {
      primary: '#C2D48B',
      container: '#38431B',
      onContainer: '#ECF2D7',
      subtle: '#282E1A',
    },
  },
  gold: {
    key: 'gold',
    label: 'Oro',
    dot: '#C79B2E',
    light: {
      primary: '#9A7416',
      container: '#F8ECC6',
      onContainer: '#3B2B05',
      subtle: '#FDF7E6',
    },
    dark: {
      primary: '#EDD07E',
      container: '#4D3C12',
      onContainer: '#FBF2D6',
      subtle: '#332A16',
    },
  },
  peach: {
    key: 'peach',
    label: 'Pesca',
    dot: '#D9825B',
    light: {
      primary: '#B3603B',
      container: '#FCE1D4',
      onContainer: '#451F0E',
      subtle: '#FEF2EC',
    },
    dark: {
      primary: '#F5B598',
      container: '#542E1D',
      onContainer: '#FDE8DE',
      subtle: '#36231B',
    },
  },
  espresso: {
    key: 'espresso',
    label: 'Caffè',
    dot: '#8C6B5A',
    light: {
      primary: '#6D5041',
      container: '#EAE0DA',
      onContainer: '#2E1F18',
      subtle: '#F5F0ED',
    },
    dark: {
      primary: '#CBB1A3',
      container: '#3F3028',
      onContainer: '#F0E7E2',
      subtle: '#2B231F',
    },
  },
};

const SECTION_COLOR_ORDER: SectionColorKey[] = [
  // Rossi, coralli, aranci e ori
  'crimson',
  'coral',
  'terracotta',
  'peach',
  'amber',
  'gold',
  // Ocra e verdi
  'ochre',
  'olive',
  'sage',
  'emerald',
  'mint',
  'teal',
  // Ciano, blu e viola
  'cyan',
  'sky',
  'blue',
  'cobalt',
  'indigo',
  'violet',
  // Lavanda, prugna, rosa e neutri
  'lavender',
  'plum',
  'berry',
  'rose',
  'espresso',
  'slate',
];

export const SECTION_COLOR_LIST: SectionPalette[] = SECTION_COLOR_ORDER.map(
  (key) => SECTION_PALETTES[key]
);

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [128, 128, 128];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function mixHex(baseHex: string, tintHex: string, tintWeight: number): string {
  const [r1, g1, b1] = parseHexRgb(baseHex);
  const [r2, g2, b2] = parseHexRgb(tintHex);
  const w = Math.max(0, Math.min(1, tintWeight));
  const r = Math.round(r1 * (1 - w) + r2 * w);
  const g = Math.round(g1 * (1 - w) + g2 * w);
  const b = Math.round(b1 * (1 - w) + b2 * w);
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase()}`;
}

export const NEUTRAL_SURFACE_VARS = {
  light: {
    '--surface': '#F4F5F7',
    '--surface-rail': '#ECEEF1',
    '--surface-container': '#ECEEF1',
    '--surface-container-low': '#F8F9FA',
    '--surface-container-high': '#E2E5EA',
    '--surface-sheet': '#FFFFFF',
    '--outline': '#D2D6DC',
    '--outline-subtle': '#E3E6EB',
  },
  dark: {
    '--surface': '#151719',
    '--surface-rail': '#191C1F',
    '--surface-container': '#1F2327',
    '--surface-container-low': '#1B1E22',
    '--surface-container-high': '#282D32',
    '--surface-sheet': '#202428',
    '--outline': '#383F46',
    '--outline-subtle': '#2C3238',
  },
} as const;

export function buildSurfaceThemeVars(
  colorKey: 'neutral' | SectionColorKey,
  theme: 'light' | 'dark'
): Record<string, string> {
  if (colorKey === 'neutral' || !(colorKey in SECTION_PALETTES)) {
    return { ...NEUTRAL_SURFACE_VARS[theme] };
  }
  const pal = SECTION_PALETTES[colorKey];
  const hue = pal.dot;

  if (theme === 'dark') {
    return {
      '--surface': mixHex('#121417', hue, 0.12),
      '--surface-rail': mixHex('#15181C', hue, 0.16),
      '--surface-container': mixHex('#1B2026', hue, 0.2),
      '--surface-container-low': mixHex('#171B20', hue, 0.14),
      '--surface-container-high': mixHex('#222830', hue, 0.27),
      '--surface-sheet': mixHex('#1C2025', hue, 0.07),
      '--outline': mixHex('#2F363E', hue, 0.3),
      '--outline-subtle': mixHex('#232930', hue, 0.22),
    };
  }

  return {
    '--surface': mixHex('#FFFFFF', hue, 0.12),
    '--surface-rail': mixHex('#FFFFFF', hue, 0.15),
    '--surface-container': mixHex('#FFFFFF', hue, 0.17),
    '--surface-container-low': mixHex('#FFFFFF', hue, 0.06),
    '--surface-container-high': mixHex('#FFFFFF', hue, 0.24),
    '--surface-sheet': '#FFFFFF',
    '--outline': mixHex('#FFFFFF', hue, 0.34),
    '--outline-subtle': mixHex('#FFFFFF', hue, 0.21),
  };
}
