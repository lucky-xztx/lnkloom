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
  { id: 'liquid-glass', name: '液态玻璃', description: '无色透明底，桌面版使用系统玻璃', mode: 'light', builtin: true, previewBg: '#ededed', previewFg: '#0d1117', previewAccent: '#007aff' },
  { id: 'liquid-glass-dark', name: '暗夜液态玻璃', description: '中性暗色透明底，桌面版使用系统玻璃', mode: 'dark', builtin: true, previewBg: '#151515', previewFg: '#f5f7fb', previewAccent: '#4da3ff' },
  { id: 'apple-glass', name: '苹果毛玻璃', description: '浅色磨砂玻璃与克制蓝', mode: 'light', builtin: true, previewBg: '#f4f7fc', previewFg: '#172033', previewAccent: '#0071e3' },
  { id: 'apple-glass-dark', name: '暗夜毛玻璃', description: '深空磨砂玻璃与柔光描边', mode: 'dark', builtin: true, previewBg: '#141920', previewFg: '#edf3fe', previewAccent: '#5e9eff' },
  { id: 'minimal-light', name: '极简纯白', description: '干净的中性色与靛蓝', mode: 'light', builtin: true, previewBg: '#fafbfe', previewFg: '#252b3a', previewAccent: '#3b5bdb' },
  { id: 'vellum-paper', name: '羊皮暖纸', description: '柔和暖纸与复古墨色', mode: 'light', builtin: true, previewBg: '#faf3e6', previewFg: '#372a23', previewAccent: '#a54f43' },
  { id: 'matcha-mist', name: '清茶微雾', description: '淡青雾色与竹墨绿', mode: 'light', builtin: true, previewBg: '#f2f7f2', previewFg: '#253b30', previewAccent: '#2f7d57' },
  { id: 'obsidian-night', name: '暗夜墨黑', description: '低亮度背景与紫色强调', mode: 'dark', builtin: true, previewBg: '#18171c', previewFg: '#ece8f4', previewAccent: '#a78bfa' },
  { id: 'slate-nord', name: '极光冷灰', description: '北欧冷灰蓝与冰青', mode: 'dark', builtin: true, previewBg: '#252d3a', previewFg: '#e7edf5', previewAccent: '#88cbd3' },
  { id: 'rose-pine', name: '暮色玫瑰', description: '低饱和暮蓝与玫瑰金', mode: 'dark', builtin: true, previewBg: '#211e2b', previewFg: '#f3ebf4', previewAccent: '#ebbcba' },
];
