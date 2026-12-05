import type { AppSettings } from './types';

export const COVER_COLORS = ['#3b6ef5', '#e5484d', '#30a46c', '#f5a524', '#8e4ec6', '#1f2430'] as const;

export const DEFAULT_COLOR_PRESETS = ['#1f2430', '#3b6ef5', '#e5484d', '#30a46c', '#f5a524', '#8e4ec6'];

export const DEFAULT_SETTINGS: AppSettings = {
  // Fingers draw until an Apple Pencil is used (see penOnlyChosen).
  penOnly: false,
  penOnlyChosen: false,
  sidebarCollapsed: false,
  libraryView: 'grid',
  colorPresets: DEFAULT_COLOR_PRESETS,
  lastBackupAt: null,
  toolPresets: {
    pen: { tool: 'pen', color: '#1f2430', width: 2.2 },
    monoline: { tool: 'monoline', color: '#3b6ef5', width: 3 },
    highlighter: { tool: 'highlighter', color: '#ffd60a', width: 14 },
  },
};
