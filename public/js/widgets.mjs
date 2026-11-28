// Переиспользуемые виджеты: тосты, диалоги, поля, переключатели.
import { icon, el } from './icons.mjs';

let toastHost = null;
function host() {
  if (!toastHost) { toastHost = el(`<div class="toasts"></div>`); document.body.appendChild(toastHost); }
  return toastHost;
}

export function toast(message, kind = 'info', ms = 3600) {
  const icoName = kind === 'ok' ? 'Check' : kind === 'err' ? 'CircleAlert' : 'Info';
  const t = el(`<div class="toast ${kind}"><span class="ico">${icon(icoName)}</span><div>${message}</div></div>`);
  host().appendChild(t);
  setTimeout(() => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 240);
  }, ms);
  return t;
}

export function dialog({ title, text = '', bodyHtml = '', actions = [] }) {
  const veil = el(`<div class="dialog-veil"></div>`);
  const d = el(`<div class="dialog" role="dialog" aria-modal="true">
    <div class="dialog-title">${title}</div>
    ${text ? `<div class="dialog-text">${text}</div>` : ''}
    ${bodyHtml}
    <div class="dialog-actions"></div>
  </div>`);
  const act = d.querySelector('.dialog-actions');
  const close = (value) => { veil.remove(); document.removeEventListener('keydown', onKey); resolve?.(value); };
  for (const a of actions) {
    const b = el(`<button class="btn ${a.kind || ''}">${a.label}</button>`);
    b.addEventListener('click', () => close(a.value));
    act.appendChild(b);
  }
  const onKey = (e) => {
    if (e.key === 'Escape') close(null);
    if (e.key === 'Enter') { const primary = actions.find((a) => a.kind === 'btn-primary' || a.primary); if (primary) close(primary.value); }
  };
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  veil.appendChild(d);
  veil.addEventListener('mousedown', (e) => { if (e.target === veil) close(null); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(veil);
  const first = d.querySelector('.text-input') || d.querySelector('button');
  first?.focus();
  return Object.assign(promise, { close });
}

export function confirmDialog(title, text, { danger = false, okLabel = 'Удалить' } = {}) {
  return dialog({
    title, text,
    actions: [
      { label: 'Отмена', value: false },
      { label: okLabel, value: true, kind: danger ? 'btn-danger' : 'btn-primary', primary: true },
    ],
  });
}

export function promptDialog(title, text, value = '') {
  let inputEl;
  const p = dialog({
    title, text,
    bodyHtml: `<input class="text-input" type="text" value="${String(value).replace(/"/g, '&quot;')}">`,
    actions: [
      { label: 'Отмена', value: null },
      { label: 'Сохранить', value: true, kind: 'btn-primary', primary: true },
    ],
  });
  inputEl = document.querySelector('.dialog-veil .text-input:last-of-type') || document.querySelector('.dialog-veil .text-input');
  if (inputEl) {
    inputEl.select();
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); const ok = document.querySelector('.dialog-veil .dialog-actions .btn-primary'); ok?.click(); }
    });
  }
  return p.then((v) => (v ? (inputEl ? inputEl.value.trim() : value) : null));
}

export function keycap(label) {
  return `<span class="key">${label}</span>`;
}

// Селект
export function selectField({ label, options, value, onChange, id }) {
  const wrap = el(`<div class="field">
    ${label ? `<label class="label" ${id ? `for="${id}"` : ''}>${label}</label>` : ''}
    <select class="select" ${id ? `id="${id}"` : ''}>
      ${options.map((o) => `<option value="${o.value}">${o.label}</option>`).join('')}
    </select>
  </div>`);
  const s = wrap.querySelector('select');
  s.value = value;
  s.addEventListener('change', () => onChange?.(s.value));
  return wrap;
}

// Слайдер с числом
export function sliderField({ label, min, max, step = 1, value, onChange, format = (v) => String(v) }) {
  const wrap = el(`<div class="field">
    <div class="field-head"><span class="label">${label}</span><span class="field-value"></span></div>
    <input type="range" min="${min}" max="${max}" step="${step}" value="${value}">
  </div>`);
  const r = wrap.querySelector('input');
  const v = wrap.querySelector('.field-value');
  const upd = () => { v.textContent = format(parseFloat(r.value)); };
  upd();
  r.addEventListener('input', () => { upd(); onChange?.(parseFloat(r.value)); });
  return wrap;
}

// Переключатель
export function toggleRow({ label, value, onChange, hint }) {
  const wrap = el(`<div class="row-between" style="padding:2px 0">
    <div><div style="font-size:13px">${label}</div>${hint ? `<div style="font-size:11.5px;color:var(--tx3)">${hint}</div>` : ''}</div>
    <label class="toggle"><input type="checkbox" ${value ? 'checked' : ''}><span class="tr"></span><span class="kn"></span></label>
  </div>`);
  wrap.querySelector('input').addEventListener('change', (e) => onChange?.(e.target.checked));
  return wrap;
}

// Сегментированный переключатель
export function segmented({ options, value, onChange }) {
  const wrap = el(`<div class="segmented">${options.map((o) => `<button type="button" value="${o.value}">${o.label}</button>`).join('')}</div>`);
  const sync = () => wrap.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.value === String(value)));
  sync();
  wrap.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    value = b.value;
    sync();
    onChange?.(b.value);
  });
  return wrap;
}

export function card(title, { ico = null, sideHtml = '' } = {}) {
  const c = el(`<div class="card">
    ${title ? `<div class="card-title">${ico ? `<span class="card-title-ico">${icon(ico)}</span>` : ''}<span>${title}</span><span class="card-title-side">${sideHtml}</span></div>` : ''}
  </div>`);
  return c;
}

export function statCell(k, v) {
  return `<div class="stat-cell"><div class="k">${k}</div><div class="v">${v}</div></div>`;
}

export function badge(text, kind = '') {
  return `<span class="badge ${kind}">${text}</span>`;
}
