// Values stored in the three selects are always API units (seconds or claims).
export function setupSettings(tr) {
  const $ = (id) => document.getElementById(id);
  const dialog = $('customDialog');
  const amount = $('amount');
  const unit = $('unit');
  const controls = {
    ttl: { max: 2592000, factors: [60, 3600, 86400] },
    seconds: { max: 3600, factors: [1, 60] },
    views: { max: 100, factors: [1] },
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
    const value = String(count * scale);
    const existing = custom.get(current.id);
    if (existing) {
      existing.option.remove();
      custom.delete(current.id);
    }
    if (![...current.options].some((option) => option.value === value)) {
      const option = new Option('', value);
      current.add(option, current.options.length - 1);
      custom.set(current.id, { option, scale });
      refresh();
    }
    current.value = value;
    current.dispatchEvent(new Event('change'));
    dialog.close();
  };
  return refresh;
}
