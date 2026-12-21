import { $, tr, show, report, lifetime } from './ui.js';
import { setupSettings, suggestedTime } from './settings.js';
import { sealBinary } from './crypto.js';
import { configure, getToken, finishChallenge } from './verification.js';
import { upload } from './transport.js';
import { share } from './share.js';
import { passwordControls } from './password.js';

export function compose(attachments) {
  const form = $('compose');
  const message = $('message');
  const settings = setupSettings(tr);
  const password = passwordControls();
  const generate = $('generate');
  let stage;
  let percent;

  function hint() {
    const seconds = Number($('seconds').value);
    const recommended = suggestedTime(message.value, attachments.draft, seconds);
    const visible = !!(message.value.trim() || attachments.draft.length) && seconds < recommended;
    $('readingTip').hidden = !visible;
    if (!visible) return;
    $('tipText').textContent = tr(
      '按内容估算，' + seconds + ' 秒可能不够。',
      seconds + 's may be too short for this note.',
      seconds + '秒では読み切れない可能性があります。',
    );
    $('extend').textContent = tr(
      '改为 ' + recommended + ' 秒',
      'Use ' + recommended + 's',
      recommended + '秒に変更',
    );
    $('extend').onclick = () => settings.setSeconds(recommended);
  }

  function progress(next, value) {
    stage = next;
    percent = value;
    $('delivery').hidden = !stage;
    generate.hidden = !!stage;
    if (!stage) return;
    const labels = {
      verify: tr('正在验证…', 'Verifying…'),
      encrypt: tr('正在本地加密…', 'Encrypting on this device…'),
      upload: tr('正在上传密文…', 'Uploading encrypted note…'),
      confirm: tr('已上传，等待保存确认…', 'Uploaded. Waiting for confirmation…'),
    };
    $('stage').textContent = labels[stage];
    if (value === undefined) $('progress').removeAttribute('value');
    else $('progress').value = value;
    $('percent').textContent = value === undefined ? '' : value + '%';
  }

  message.oninput = () => {
    $('length').textContent = message.value.length;
    message.setCustomValidity('');
    hint();
  };
  $('editor').addEventListener('attachmentschange', hint);
  $('seconds').addEventListener('change', hint);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (generate.disabled) return;
    if (!message.value.trim() && !attachments.draft.length) {
      message.setCustomValidity(tr('请写下内容或添加附件。', 'Enter a note or add a file.'));
      message.reportValidity();
      return;
    }
    const controls = [...form.elements].filter((el) => !el.disabled && !el.closest('#challenge'));
    for (const el of controls) el.disabled = true;
    $('status').textContent = '';
    form.setAttribute('aria-busy', 'true');
    let phase = 'verify';
    try {
      progress('verify');
      const token = await getToken();
      if (token === false || lifetime.signal.aborted) return;
      phase = 'encrypt';
      progress(phase);
      const views = Number($('views').value);
      const seconds = Number($('seconds').value);
      const ttl = Number($('ttl').value);
      const locked = $('protect').checked;
      const { recipient, manager, ciphertext, metadata } = await sealBinary(
        message.value,
        attachments.draft,
        $('password').value,
      );
      phase = 'upload';
      const { expiresAt } = await upload(
        { ...metadata, ttl, views, seconds, token },
        ciphertext,
        progress,
        lifetime.signal,
      );
      if (lifetime.signal.aborted) return;
      share({ recipient, manager, expiresAt, views, seconds, locked, generated: password.getGenerated() });
      form.reset();
      attachments.clear();
      finishChallenge(true);
    } catch (error) {
      report(error, phase);
      finishChallenge(false);
    } finally {
      for (const el of controls) el.disabled = false;
      form.removeAttribute('aria-busy');
      progress();
    }
  };
  show('compose', () => {
    settings.refresh();
    password.refresh();
    hint();
    progress(stage, percent);
  });
  configure();
}
