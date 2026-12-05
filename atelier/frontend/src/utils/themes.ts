export type ThemeId =
  | 'indigo-dark'
  | 'amoled-dark'
  | 'slate-dark'
  | 'violet-dark'
  | 'espresso-dark'
  | 'forest-dark'
  | 'light';

export interface ThemePreset {
  id: ThemeId;
  name: string;
  description: string;
  isDark: boolean;
  swatches: [string, string, string];
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'indigo-dark',
    name: 'Índigo Cósmico',
    description: 'Escuro profundo com destaque azul-violeta',
    isDark: true,
    swatches: ['#0b0a18', '#141229', '#5e72ff'],
  },
  {
    id: 'amoled-dark',
    name: 'Preto AMOLED',
    description: 'Preto puro com contraste máximo para telas OLED',
    isDark: true,
    swatches: ['#000000', '#0b0b0f', '#6e7bff'],
  },
  {
    id: 'slate-dark',
    name: 'Ardósia Noturna',
    description: 'Azul petróleo escuro com destaque ciano',
    isDark: true,
    swatches: ['#0f172a', '#1e293b', '#38bdf8'],
  },
  {
    id: 'violet-dark',
    name: 'Grafite Violeta',
    description: 'Roxo grafite suave com acento púrpura',
    isDark: true,
    swatches: ['#110f1a', '#1b1729', '#a855f7'],
  },
  {
    id: 'espresso-dark',
    name: 'Café Ateliê',
    description: 'Tons quentes terrosos para leitura prolongada',
    isDark: true,
    swatches: ['#120f0d', '#1c1714', '#e59c73'],
  },
  {
    id: 'forest-dark',
    name: 'Floresta Escura',
    description: 'Verde profundo relaxante com destaque esmeralda',
    isDark: true,
    swatches: ['#0a1410', '#11211b', '#34d399'],
  },
  {
    id: 'light',
    name: 'Claro Clássico',
    description: 'Interface clara para ambientes bem iluminados',
    isDark: false,
    swatches: ['#f6f6fb', '#ffffff', '#4f63f6'],
  },
];

export function isDarkTheme(id: ThemeId): boolean {
  return id !== 'light';
}
