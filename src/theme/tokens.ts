import type { CardFlag, ThemeMode } from '@/core/types';

export interface ThemePalette {
  mode: 'light' | 'dark' | 'oled';
  isDark: boolean;
  isOled: boolean;
  bg: string;
  surface: string;
  surfaceMuted: string;
  surfaceElevated: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  newBlue: string;
  newBlueSoft: string;
  learnAmber: string;
  learnAmberSoft: string;
  reviewGreen: string;
  reviewGreenSoft: string;
  againRed: string;
  againRedSoft: string;
  hardAmber: string;
  hardAmberSoft: string;
  goodGreen: string;
  goodGreenSoft: string;
  easyViolet: string;
  easyVioletSoft: string;
  tabBarBg: string;
  shadowColor: string;
}

export const LIGHT_PALETTE: ThemePalette = {
  mode: 'light',
  isDark: false,
  isOled: false,
  bg: '#FAF7F2',
  surface: '#FFFFFF',
  surfaceMuted: '#F1ECE3',
  surfaceElevated: '#FFFFFF',
  border: 'rgba(24, 24, 27, 0.105)',
  borderStrong: 'rgba(24, 24, 27, 0.16)',
  text: '#18181B',
  textSecondary: '#3F3F46',
  textMuted: '#66666E',
  accent: '#1D4ED8',
  accentSoft: 'rgba(29, 78, 216, 0.10)',
  accentText: '#FFFFFF',
  newBlue: '#2056C9',
  newBlueSoft: 'rgba(37, 99, 235, 0.12)',
  learnAmber: '#A25109',
  learnAmberSoft: 'rgba(217, 119, 6, 0.13)',
  reviewGreen: '#087655',
  reviewGreenSoft: 'rgba(5, 150, 105, 0.12)',
  againRed: '#BC292E',
  againRedSoft: 'rgba(220, 38, 38, 0.11)',
  hardAmber: '#A25109',
  hardAmberSoft: 'rgba(217, 119, 6, 0.12)',
  goodGreen: '#087655',
  goodGreenSoft: 'rgba(5, 150, 105, 0.12)',
  easyViolet: '#7032CB',
  easyVioletSoft: 'rgba(124, 58, 237, 0.11)',
  tabBarBg: 'rgba(250, 247, 242, 0.94)',
  shadowColor: '#18181B',
};

export const DARK_PALETTE: ThemePalette = {
  mode: 'dark',
  isDark: true,
  isOled: false,
  bg: '#121316',
  surface: '#1A1C21',
  surfaceMuted: '#22252C',
  surfaceElevated: '#262932',
  border: 'rgba(255, 255, 255, 0.105)',
  borderStrong: 'rgba(255, 255, 255, 0.16)',
  text: '#F3F1EC',
  textSecondary: '#D4D4D8',
  textMuted: '#A5A9B3',
  accent: '#60A5FA',
  accentSoft: 'rgba(96, 165, 250, 0.15)',
  accentText: '#09090B',
  newBlue: '#60A5FA',
  newBlueSoft: 'rgba(96, 165, 250, 0.16)',
  learnAmber: '#FBBF24',
  learnAmberSoft: 'rgba(251, 191, 36, 0.16)',
  reviewGreen: '#34D399',
  reviewGreenSoft: 'rgba(52, 211, 153, 0.16)',
  againRed: '#F87171',
  againRedSoft: 'rgba(248, 113, 113, 0.16)',
  hardAmber: '#FBBF24',
  hardAmberSoft: 'rgba(251, 191, 36, 0.16)',
  goodGreen: '#34D399',
  goodGreenSoft: 'rgba(52, 211, 153, 0.16)',
  easyViolet: '#A78BFA',
  easyVioletSoft: 'rgba(167, 139, 250, 0.16)',
  tabBarBg: 'rgba(18, 19, 22, 0.94)',
  shadowColor: '#000000',
};

export const OLED_PALETTE: ThemePalette = {
  ...DARK_PALETTE,
  mode: 'oled',
  isOled: true,
  bg: '#000000',
  surface: '#0C0D10',
  surfaceMuted: '#14161B',
  surfaceElevated: '#181A20',
  border: 'rgba(255, 255, 255, 0.10)',
  tabBarBg: 'rgba(0, 0, 0, 0.96)',
};

export function resolveTheme(mode: ThemeMode, systemScheme: 'light' | 'dark' | null | undefined): ThemePalette {
  if (mode === 'light') return LIGHT_PALETTE;
  if (mode === 'dark') return DARK_PALETTE;
  if (mode === 'oled') return OLED_PALETTE;
  return systemScheme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
}

export const FLAG_COLORS: Record<CardFlag, { name: string; color: string }> = {
  0: { name: 'None', color: 'transparent' },
  1: { name: 'Red', color: '#EF4444' },
  2: { name: 'Orange', color: '#F97316' },
  3: { name: 'Green', color: '#10B981' },
  4: { name: 'Blue', color: '#3B82F6' },
  5: { name: 'Pink', color: '#EC4899' },
  6: { name: 'Turquoise', color: '#14B8A6' },
  7: { name: 'Purple', color: '#8B5CF6' },
};

export const FONTS = {
  serif: 'InstrumentSerif_400Regular',
  sans: 'PlusJakartaSans_400Regular',
  sansMedium: 'PlusJakartaSans_500Medium',
  sansSemi: 'PlusJakartaSans_600SemiBold',
  sansBold: 'PlusJakartaSans_700Bold',
  mono: 'JetBrainsMono_500Medium',
  monoSemi: 'JetBrainsMono_600SemiBold',
} as const;
