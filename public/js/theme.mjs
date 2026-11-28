// Темы, акцент и настройки интерфейса. Всё живёт в localStorage,
// экспорт/импорт — JSON-файлом.

const KEY = 'sense-studio:v1';

export const DEFAULTS = {
  theme: 'graphite-dark',   // graphite-dark | ink-dark | graphite-light | warm-light
  accent: '#3ec9b6',        // цвет лазерной линии
  density: 'cozy',          // cozy | compact
  units: 'mm',              // mm | cm
  grid: true,
  pointSize: 2.2,
  autoSave: true,
  sidebarCollapsed: false,  // панель свернута до иконок
};

export const THEMES = [
  { id: 'graphite-dark', name: 'Графит', dark: true, swatch: ['#0f0f10', '#232325', '#ededed'] },
  { id: 'ink-dark', name: 'Ink', dark: true, swatch: ['#07080d', '#1a1e28', '#eef0f5'] },
  { id: 'graphite-light', name: 'Графит светлый', dark: false, swatch: ['#fafafa', '#e9e9eb', '#171717'] },
  { id: 'warm-light', name: 'Тёплая бумага', dark: false, swatch: ['#f7f4ee', '#e3dbc9', '#1f1b16'] },
];

export const ACCENTS = [
  { id: '#3ec9b6', name: 'Бирюза' },
  { id: '#6f9de8', name: 'Кобальт' },
  { id: '#d9a13e', name: 'Топаз' },
  { id: '#97b06b', name: 'Мох' },
];

let state = { ...DEFAULTS };
const subs = new Set();

function luminance(hex) {
  const m = hex.replace('#', '');
  const r = parseInt(m.slice(0, 2), 16) / 255;
  const g = parseInt(m.slice(2, 4), 16) / 255;
  const b = parseInt(m.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) state = { ...DEFAULTS, ...JSON.parse(raw) };
  } catch { state = { ...DEFAULTS }; }
  apply();
  return state;
}

export function get() { return state; }

export function set(patch) {
  state = { ...state, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* приватный режим */ }
  apply();
  for (const cb of subs) cb(state);
}

export function subscribe(cb) { subs.add(cb); return () => subs.delete(cb); }

export function apply() {
  const root = document.documentElement;
  root.dataset.theme = state.theme;
  root.dataset.density = state.density === 'compact' ? 'compact' : 'cozy';
  root.dataset.sidebar = state.sidebarCollapsed ? 'collapsed' : 'expanded';
  root.style.setProperty('--accent', state.accent);
  const lum = luminance(state.accent);
  root.style.setProperty('--accent-ink', lum > 0.45 ? '#0e1513' : '#f2f2f2');
}

export function exportSettings() {
  return JSON.stringify(state, null, 2);
}

export function importSettings(jsonText) {
  const data = JSON.parse(jsonText);
  set({ ...DEFAULTS, ...data });
}

export function unitsFactor() { return state.units === 'cm' ? 0.1 : 1; }
export function unitsLabel() { return state.units === 'cm' ? 'см' : 'мм'; }

export function fmtLen(mm) {
  const v = mm * unitsFactor();
  return v.toLocaleString('ru-RU', { maximumFractionDigits: state.units === 'cm' ? 1 : 0 }) + ' ' + unitsLabel();
}

export function fmtNum(n) {
  return Math.round(n).toLocaleString('ru-RU');
}
