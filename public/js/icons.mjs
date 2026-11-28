// Иконки: lucide (UMD-сборка загружается скриптом в index.html), 16px, штрих 1.5,
// цвет наследуется от текста.

const cache = new Map();

function renderNode(node, size) {
  const inner = node
    .map(([tag, attrs]) => {
      const a = Object.entries(attrs)
        .map(([k, v]) => `${k.replace(/([A-Z])/g, (m) => '-' + m.toLowerCase())}="${v}"`)
        .join(' ');
      return `<${tag} ${a}/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

/**
 * Возвращает SVG-строку иконки lucide.
 * @param {string} name PascalCase имя, например 'ScanLine'
 * @param {number} size
 */
export function icon(name, size = 16) {
  const key = name + '@' + size;
  if (!cache.has(key)) {
    const lib = globalThis.lucide;
    const node = lib ? (lib[name] || lib.icons?.[name]) : null;
    if (!node) { console.warn('Иконка не найдена:', name); cache.set(key, ''); }
    else cache.set(key, renderNode(node, size));
  }
  return cache.get(key);
}

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}
