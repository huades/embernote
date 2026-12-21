import { errorText } from './transport.js';
import { ja } from './ja.js';
export const $ = (id) => document.getElementById(id);
export const panel = $('panel');
export const lifetime = new AbortController();
let language = 'zh';
let refreshView = () => {};
let currentStatus;
export const tr = (zh, en, jp) => {
  if (language === 'ja') return jp ?? ja[zh] ?? en;
  return language === 'en' ? en : zh;
};
const translations = [];
for (const [source, attr] of [
  ['data-en', null],
  ['data-en-label', 'aria-label'],
  ['data-en-placeholder', 'placeholder'],
]) {
  for (const el of document.querySelectorAll('[' + source + ']')) {
    const zh = attr ? el.getAttribute(attr) : el.textContent;
    const en = el.getAttribute(source);
    translations.push(() => {
      if (attr) el.setAttribute(attr, tr(zh, en));
      else el.textContent = tr(zh, en);
    });
  }
}

function translate(refresh) {
  document.documentElement.lang = tr('zh-CN', 'en');
  document.title = tr('烬信 EmberNote · 阅后即焚', 'EmberNote · Burn after reading');
  $('langLabel').textContent = { zh: '简中', en: 'EN', ja: '日本語' }[language];
  for (const update of translations) update();
  refresh();
  refreshView();
  if ($('status').textContent && currentStatus) $('status').textContent = currentStatus();
}

function preference(id, key, update) {
  const control = $(id);
  try {
    const value = localStorage.getItem(key);
    if ([...control.options].some((option) => option.value === value)) control.value = value;
  } catch {
    /* Private browsing may disable preferences. */
  }
  control.onchange = () => {
    try {
      localStorage.setItem(key, control.value);
    } catch {
      /* The preference still works for this page. */
    }
    update(control.value);
  };
  update(control.value);
}

export function initUi(refresh) {
  const system = matchMedia('(prefers-color-scheme: light)');
  function applyTheme(value) {
    const light = value === 'system' ? system.matches : value === 'light';
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    $('themeIcon').setAttribute('href', '/icons.svg#' + value);
    document.querySelector('meta[name="theme-color"]').content = light ? '#fff8ee' : '#0b0b0f';
  }
  preference('theme', 'theme', applyTheme);
  system.addEventListener('change', () => applyTheme($('theme').value));
  preference('language', 'lang', (value) => {
    language = value;
    translate(refresh);
  });
  $('help').onclick = () => $('guide').showModal();
  $('close').onclick = () => $('guide').close();
  $('guide').onclick = (event) => {
    if (event.target === $('guide') && !event.target.matches(':hover')) $('guide').close();
  };
}
export function show(id, update = () => {}) {
  for (const el of panel.querySelectorAll(':scope > section, :scope > form')) el.hidden = el.id !== id;
  $('status').textContent = '';
  currentStatus = undefined;
  refreshView = update;
  update();
  panel.style.visibility = '';
  if (id !== 'compose' && id !== 'sealed') {
    const heading = $(id).querySelector('h2');
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    if (panel.getBoundingClientRect().top < 0) panel.scrollIntoView({ block: 'start' });
  }
}

export function done(zh, en, why, reason, jpReason) {
  show('gone', () => {
    $('outcome').textContent = tr(zh, en);
    $('reason').textContent = tr(why, reason, jpReason);
  });
}

export function feedback(zh, en) {
  currentStatus = () => tr(zh, en);
  if (!lifetime.signal.aborted) $('status').textContent = currentStatus();
}

export function report(error, action) {
  currentStatus = () => errorText(error, action, tr);
  if (!lifetime.signal.aborted) $('status').textContent = currentStatus();
}
