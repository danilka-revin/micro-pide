// Хаб приложения: главный модуль подставляет сюда реализации,
// экраны вызывают — так экраны не знают друг о друге.

export const app = {
  /** перейти на экран (id: scan | editor | library | hardware | settings) */
  navigate: (id) => console.warn('navigate не готов', id),
  /** открыть меш в редакторе */
  openEditor: (mesh, name, opts) => console.warn('openEditor не готов'),
  /** диалог сохранения в библиотеку */
  saveScanDialog: (mesh, suggestedName, extra) => console.warn('saveScanDialog не готов'),
  /** статусная строка: статистика текущего меша */
  setMeshStats: (mesh) => {},
  setFps: (fps) => {},
  setBackend: (label) => {},
  /** обновить индикатор сканера в сайдбаре */
  refreshDeviceBadge: () => {},
};
