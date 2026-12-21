import { policies } from './protocol.js';

// Count CJK characters and words separately. This deliberately avoids sending
// text to a third party and is only a suggestion, never an automatic override.
export function suggestedTime(text, files, selected = 0) {
  const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
  const characters = text.match(cjk)?.length || 0;
  const words = text.replace(cjk, ' ').match(/[\p{L}\p{N}]+/gu)?.length || 0;
  const bytes = files.reduce((sum, file) => sum + file.size, 0);
  const reading = Math.max(characters / 5 + words / 3, text.trim().length / 24);
  const handling = files.length * 6 + (bytes >= 1024 * 1024 ? 12 : 0);
  if (selected >= reading + handling && selected > 0) return selected;
  return (
    [10, 30, 60, 120, 180, 300, 600, 900, 1200, 1800, 3600].find(
      (seconds) => seconds >= reading + handling,
    ) || 3600
  );
}

// Values stored in the three selects are always API units (seconds or claims).
export function setupSettings(tr) {
  const $ = (id) => document.getElementById(id);
  const dialog = $('customDialog');
  const amount = $('amount');
  const unit = $('unit');
  const controls = {
    ttl: { ...policies.ttl, factors: [60, 3600, 86400] },
    seconds: { ...policies.seconds, factors: [1, 60] },
    views: { ...policies.views, factors: [1] },
  };
  const labels = {
    1: ['秒', 'sec'],
    60: ['分钟', 'min'],
    3600: ['小时', 'hr'],
    86400: ['天', 'day'],
  };
  let current;
  const custom = new Map();
  const unitLabel = (name, scale, count) => {
    if (name === 'views') return tr('次', count === 1 ? 'view' : 'views');
    if (scale === 86400 && count !== 1) return tr('天', 'days');
    return tr(...labels[scale]);
  };

  function refresh() {
    for (const [name, { option, scale }] of custom) {
      const count = Number(option.value) / scale;
      option.textContent = count + ' ' + unitLabel(name, scale, count);
    }
  }

  function bounds() {
    const name = current.id;
    const max = controls[name].max / Number(unit.value);
    amount.max = max;
    $('range').textContent =
      tr('可选范围 ', 'Range ') + '1 – ' + max + ' ' + unitLabel(name, Number(unit.value), max);
  }

  for (const [name, { factors }] of Object.entries(controls)) {
    const select = $(name);
    let previous = select.value;
    select.onchange = () => {
      if (select.value !== 'custom') {
        previous = select.value;
        return;
      }
      select.value = previous;
      current = select;
      $('customTitle').textContent =
        tr('自定义', 'Custom ') + select.closest('label').querySelector('span span').textContent;
      unit.hidden = name === 'views';
      $('times').hidden = !unit.hidden;
      unit.replaceChildren(...factors.map((scale) => new Option(unitLabel(name, scale, 1), scale)));
      const scale = factors.findLast((value) => Number(previous) % value === 0);
      unit.value = String(scale);
      amount.value = Number(previous) / scale;
      bounds();
      dialog.showModal();
      amount.focus();
      amount.select();
    };
  }
  unit.onchange = bounds;
  $('cancel').onclick = () => dialog.close();
  $('customForm').onsubmit = (event) => {
    event.preventDefault();
    const scale = Number(unit.value);
    const count = amount.valueAsNumber;
    if (!Number.isSafeInteger(count) || count < 1 || count * scale > controls[current.id].max) return;
    apply(current, count * scale, scale);
    dialog.close();
  };
  function apply(select, number, scale) {
    const value = String(number);
    const existing = custom.get(select.id);
    if (existing) {
      existing.option.remove();
      custom.delete(select.id);
    }
    if (![...select.options].some((option) => option.value === value)) {
      const option = new Option('', value);
      select.add(option, select.options.length - 1);
      custom.set(select.id, { option, scale });
      refresh();
    }
    select.value = value;
    select.dispatchEvent(new Event('change'));
  }
  return { refresh, setSeconds: (seconds) => apply($('seconds'), seconds, seconds % 60 ? 1 : 60) };
}
