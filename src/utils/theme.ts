import { useEffect, useState } from 'react';

export type ThemeId =
  | 'indigo'
  | 'blue'
  | 'cobalt'
  | 'sky'
  | 'slate'
  | 'violet'
  | 'magenta'
  | 'rose'
  | 'burgundy'
  | 'coral'
  | 'amber'
  | 'bronze';

export interface ThemePreset {
  id: ThemeId;
  name: string;
  description: string;
  accent: string;
  accentHover: string;
  accentSecondary: string;
  accentSoft: string;
  accentMid: string;
  accentDeep: string;
  selectedBg: string;
  appBg: string;
  sidebarBg: string;
  heatLow: string;
  heatMidLow: string;
  heatMid: string;
  heatMidHigh: string;
  heatHigh: string;
  swatchRing: string;
}

export const DEFAULT_THEME_ID: ThemeId = 'indigo';
const STORAGE_KEY = 'splitbills_theme_preset';
const EVENT_NAME = 'splitbills-theme-change';

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'indigo',
    name: 'Royal Indigo',
    description: 'Clean fintech neutral with indigo accents',
    accent: '#4f46e5',
    accentHover: '#4338ca',
    accentSecondary: '#818cf8',
    accentSoft: '#c7d2fe',
    accentMid: '#6366f1',
    accentDeep: '#3730a3',
    selectedBg: '#edeeff',
    appBg: '#f4f5fa',
    sidebarBg: '#eef0f6',
    heatLow: '#e8eaff',
    heatMidLow: '#c7cbfd',
    heatMid: '#8f96f9',
    heatMidHigh: '#6366f1',
    heatHigh: '#4f46e5',
    swatchRing: '#c7d2fe',
  },
  {
    id: 'blue',
    name: 'Ocean Blue',
    description: 'Crisp corporate blue on cool sky neutrals',
    accent: '#2563eb',
    accentHover: '#1d4ed8',
    accentSecondary: '#60a5fa',
    accentSoft: '#bfdbfe',
    accentMid: '#3b82f6',
    accentDeep: '#1e40af',
    selectedBg: '#eaf2ff',
    appBg: '#f3f6fb',
    sidebarBg: '#edf1f8',
    heatLow: '#e7f0ff',
    heatMidLow: '#bfd9fe',
    heatMid: '#7cb2fc',
    heatMidHigh: '#3b82f6',
    heatHigh: '#2563eb',
    swatchRing: '#bfdbfe',
  },
  {
    id: 'cobalt',
    name: 'Cobalt Navy',
    description: 'Deep executive navy on crisp ice-gray',
    accent: '#1e3a8a',
    accentHover: '#172554',
    accentSecondary: '#3b82f6',
    accentSoft: '#bfdbfe',
    accentMid: '#1d4ed8',
    accentDeep: '#172554',
    selectedBg: '#e8eef9',
    appBg: '#f2f4f8',
    sidebarBg: '#eaedf4',
    heatLow: '#e5ebf7',
    heatMidLow: '#bac9ec',
    heatMid: '#6c8ed6',
    heatMidHigh: '#2e55b5',
    heatHigh: '#1e3a8a',
    swatchRing: '#bac9ec',
  },
  {
    id: 'sky',
    name: 'Sky Azure',
    description: 'Airy azure blue on bright cool mist',
    accent: '#0284c7',
    accentHover: '#0369a1',
    accentSecondary: '#38bdf8',
    accentSoft: '#bae6fd',
    accentMid: '#0ea5e9',
    accentDeep: '#0c4a6e',
    selectedBg: '#e6f4fc',
    appBg: '#f2f7fa',
    sidebarBg: '#ebf2f6',
    heatLow: '#e4f3fc',
    heatMidLow: '#bae6fd',
    heatMid: '#67c8f8',
    heatMidHigh: '#0ea5e9',
    heatHigh: '#0284c7',
    swatchRing: '#bae6fd',
  },
  {
    id: 'slate',
    name: 'Slate Graphite',
    description: 'Understated monochrome charcoal aesthetic',
    accent: '#334155',
    accentHover: '#1e293b',
    accentSecondary: '#64748b',
    accentSoft: '#cbd5e1',
    accentMid: '#475569',
    accentDeep: '#0f172a',
    selectedBg: '#eaedf2',
    appBg: '#f4f5f7',
    sidebarBg: '#eceef2',
    heatLow: '#eaeef2',
    heatMidLow: '#cbd5e1',
    heatMid: '#94a3b8',
    heatMidHigh: '#475569',
    heatHigh: '#1e293b',
    swatchRing: '#cbd5e1',
  },
  {
    id: 'violet',
    name: 'Plum Violet',
    description: 'Modern editorial violet & soft pearl surfaces',
    accent: '#7c3aed',
    accentHover: '#6d28d9',
    accentSecondary: '#a78bfa',
    accentSoft: '#ddd6fe',
    accentMid: '#8b5cf6',
    accentDeep: '#5b21b6',
    selectedBg: '#f2ecff',
    appBg: '#f6f4fa',
    sidebarBg: '#f0edf6',
    heatLow: '#f0e9ff',
    heatMidLow: '#ddd6fe',
    heatMid: '#b59bf8',
    heatMidHigh: '#8b5cf6',
    heatHigh: '#7c3aed',
    swatchRing: '#ddd6fe',
  },
  {
    id: 'magenta',
    name: 'Berry Magenta',
    description: 'Vibrant berry fuchsia on soft lilac-stone',
    accent: '#a21caf',
    accentHover: '#86198f',
    accentSecondary: '#d946ef',
    accentSoft: '#f5d0fe',
    accentMid: '#c026d3',
    accentDeep: '#701a75',
    selectedBg: '#f9ebfb',
    appBg: '#f8f4f9',
    sidebarBg: '#f2ecf3',
    heatLow: '#f8e9fa',
    heatMidLow: '#f0c3f7',
    heatMid: '#dc79eb',
    heatMidHigh: '#c026d3',
    heatHigh: '#a21caf',
    swatchRing: '#f0c3f7',
  },
  {
    id: 'rose',
    name: 'Crimson Rose',
    description: 'High-contrast modern rose on cool stone',
    accent: '#be123c',
    accentHover: '#9f1239',
    accentSecondary: '#f43f5e',
    accentSoft: '#fecdd3',
    accentMid: '#e11d48',
    accentDeep: '#881337',
    selectedBg: '#fcebf0',
    appBg: '#f7f4f5',
    sidebarBg: '#f2ecef',
    heatLow: '#fce9ee',
    heatMidLow: '#f8c6d1',
    heatMid: '#ec7c96',
    heatMidHigh: '#e11d48',
    heatHigh: '#be123c',
    swatchRing: '#f8c6d1',
  },
  {
    id: 'burgundy',
    name: 'Burgundy Wine',
    description: 'Deep refined oxblood on soft blush-stone',
    accent: '#7f1d32',
    accentHover: '#631526',
    accentSecondary: '#be4b66',
    accentSoft: '#f1ccd5',
    accentMid: '#9f233f',
    accentDeep: '#50101f',
    selectedBg: '#f7eaee',
    appBg: '#f6f3f4',
    sidebarBg: '#f0ebed',
    heatLow: '#f6e7eb',
    heatMidLow: '#e8bfc9',
    heatMid: '#c67387',
    heatMidHigh: '#9f233f',
    heatHigh: '#7f1d32',
    swatchRing: '#e8bfc9',
  },
  {
    id: 'coral',
    name: 'Sunset Coral',
    description: 'Warm terracotta-coral on clean linen surfaces',
    accent: '#c2410c',
    accentHover: '#9a3412',
    accentSecondary: '#f97316',
    accentSoft: '#fed7aa',
    accentMid: '#ea580c',
    accentDeep: '#7c2d12',
    selectedBg: '#fdf0e7',
    appBg: '#f8f5f3',
    sidebarBg: '#f3eee9',
    heatLow: '#fcede3',
    heatMidLow: '#fbcfaa',
    heatMid: '#f6985e',
    heatMidHigh: '#ea580c',
    heatHigh: '#c2410c',
    swatchRing: '#fbcfaa',
  },
  {
    id: 'amber',
    name: 'Warm Amber',
    description: 'Warm sandstone canvas with copper-amber accents',
    accent: '#c26b0e',
    accentHover: '#a35709',
    accentSecondary: '#e59a3a',
    accentSoft: '#f7d9b0',
    accentMid: '#d97706',
    accentDeep: '#8c4906',
    selectedBg: '#fcf1e2',
    appBg: '#f7f5f2',
    sidebarBg: '#f2efe9',
    heatLow: '#fbf0e0',
    heatMidLow: '#f5d7ab',
    heatMid: '#e8ad5c',
    heatMidHigh: '#d97706',
    heatHigh: '#b45309',
    swatchRing: '#f5d7ab',
  },
  {
    id: 'bronze',
    name: 'Espresso Bronze',
    description: 'Private-banking bronze on warm parchment',
    accent: '#784824',
    accentHover: '#5e361a',
    accentSecondary: '#b47849',
    accentSoft: '#e8d0ba',
    accentMid: '#945b30',
    accentDeep: '#4a2a13',
    selectedBg: '#f5ede5',
    appBg: '#f6f4f1',
    sidebarBg: '#f0ece7',
    heatLow: '#f4ebe2',
    heatMidLow: '#dfc4ab',
    heatMid: '#bd8d63',
    heatMidHigh: '#945b30',
    heatHigh: '#784824',
    swatchRing: '#dfc4ab',
  },
];

export const getThemePreset = (id: string | null | undefined): ThemePreset => {
  return THEME_PRESETS.find((t) => t.id === id) || THEME_PRESETS[0];
};

export const getSavedThemeId = (): ThemeId => {
  if (typeof window === 'undefined') return DEFAULT_THEME_ID;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY) as ThemeId | null;
    if (saved && THEME_PRESETS.some((t) => t.id === saved)) return saved;
  } catch {
    // ignore storage failures
  }
  return DEFAULT_THEME_ID;
};

export const applyTheme = (id: ThemeId): void => {
  if (typeof window === 'undefined') return;
  const preset = getThemePreset(id);
  document.documentElement.setAttribute('data-theme', preset.id);
  try {
    window.localStorage.setItem(STORAGE_KEY, preset.id);
  } catch {
    // ignore storage failures
  }
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: preset.id }));
};

export const useAppTheme = (): {
  themeId: ThemeId;
  preset: ThemePreset;
  setTheme: (id: ThemeId) => void;
} => {
  const [themeId, setThemeId] = useState<ThemeId>(() => getSavedThemeId());

  useEffect(() => {
    const handler = (e: Event) => {
      const next = (e as CustomEvent<ThemeId>).detail;
      if (next && THEME_PRESETS.some((t) => t.id === next)) {
        setThemeId(next);
      }
    };
    window.addEventListener(EVENT_NAME, handler);
    return () => window.removeEventListener(EVENT_NAME, handler);
  }, []);

  const setTheme = (id: ThemeId) => {
    applyTheme(id);
    setThemeId(id);
  };

  return {
    themeId,
    preset: getThemePreset(themeId),
    setTheme,
  };
};
