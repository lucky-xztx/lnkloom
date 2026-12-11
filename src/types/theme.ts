export interface ThemeMeta {
  id: string;
  name: string;
  description: string;
  mode: 'light' | 'dark';
  builtin: boolean;
  previewBg: string;
  previewFg: string;
  previewAccent: string;
}

export const builtinThemes: ThemeMeta[] = [
  { id: 'minimal-light', name: '极简白', description: '中性浅色与淡紫强调', mode: 'light', builtin: true, previewBg: '#fcfbf9', previewFg: '#252336', previewAccent: '#6947bc' },
  { id: 'vellum-paper', name: '羊皮暖纸', description: '柔和暖纸与复古墨色', mode: 'light', builtin: true, previewBg: '#faf3e6', previewFg: '#372a23', previewAccent: '#a54f43' },
  { id: 'obsidian-night', name: '暗夜墨黑', description: '低亮度背景与紫色强调', mode: 'dark', builtin: true, previewBg: '#18171c', previewFg: '#ece8f4', previewAccent: '#b79af4' },
  { id: 'slate-nord', name: '冷灰极光', description: '冷调深灰与青色强调', mode: 'dark', builtin: true, previewBg: '#252d3a', previewFg: '#e7edf5', previewAccent: '#88cbd3' },
];
