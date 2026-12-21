import { $, tr, feedback, lifetime } from './ui.js';
import { randomToken } from './protocol.js';

export function passwordControls() {
  const toggle = $('protect');
  const field = $('password');
  let generated = false;
  function refresh() {
    const visible = field.type === 'text';
    $('showPassword').textContent = visible ? tr('隐藏', 'Hide') : tr('显示', 'Show');
    $('showPassword').setAttribute('aria-pressed', String(visible));
  }
  function reset() {
    generated = false;
    field.type = 'password';
    field.value = '';
    field.hidden = field.disabled = $('passwordTools').hidden = !toggle.checked;
    refresh();
  }
  toggle.onchange = () => {
    reset();
    if (toggle.checked) field.focus();
  };
  field.oninput = () => {
    generated = false;
  };
  $('showPassword').onclick = () => {
    field.type = field.type === 'password' ? 'text' : 'password';
    refresh();
  };
  $('randomPassword').onclick = () => {
    field.value = randomToken(18);
    field.type = 'text';
    generated = true;
    refresh();
    feedback('请单独复制密码，通过其他渠道发送。', 'Copy the password and send it separately.');
  };
  $('copyPassword').onclick = async () => {
    if (!field.value) {
      field.focus();
      return;
    }
    try {
      await navigator.clipboard.writeText(field.value);
      if (!$('compose').hidden) feedback('密码已复制，请单独发送。', 'Password copied. Send it separately.');
    } catch {
      if (!toggle.checked || $('compose').hidden || lifetime.signal.aborted) return;
      field.type = 'text';
      refresh();
      field.focus();
      field.select();
      feedback('已选中密码，请手动复制。', 'Password selected. Copy it manually.');
    }
  };
  return { refresh, getGenerated: () => (generated ? field.value : '') };
}
