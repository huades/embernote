import { $, panel, tr, show, done, report, feedback, lifetime } from './ui.js';
import { parseFragment, unseal, unsealBundle } from './crypto.js';
import { claim } from './transport.js';
import { burn } from './burn.js';
import { startFuse } from './fuse.js';
import { openEnvelope } from './unseal.js';

export async function receive(fragment, attachments) {
  let key, version, packet, stopReading;
  function read(text, files, seconds, remaining) {
    key = packet = null;
    $('passphrase').value = '';
    $('plain').textContent = text;
    attachments.receive(files);
    text = '';
    files = null;
    const total = seconds * 1000;
    const deadline = Date.now() + total;
    const start = performance.now();
    const remainingMs = () =>
      Math.max(0, Math.min(deadline - Date.now(), total - (performance.now() - start)));
    let stopFuse = () => {};
    let interval;
    let expired = false;
    function tick() {
      if (expired) return;
      const left = Math.ceil(remainingMs() / 1000);
      $('timer').textContent = tr(left + ' 秒后焚毁', 'Burns in ' + left + 's');
      $('timer').classList.toggle('urgent', left <= 3);
      if ($('preview').open) $('previewTimer').textContent = $('timer').textContent;
      if (!left) return void stopReading?.();
      // Never reveal a stale frame on resume. A hidden tab may throttle timers.
      document.documentElement.classList.toggle('covered', document.hidden && $('shield').checked);
    }
    stopReading = async () => {
      stopReading = null;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', tick);
      expired = true;
      // Keep the card in place during the burn after its contents are cleared.
      const contents = $('contents');
      contents.style.height = contents.offsetHeight + 'px';
      $('plain').replaceChildren();
      attachments.clear();
      document.documentElement.classList.remove('covered');
      stopFuse();
      $('burn').disabled = true;
      $('timer').textContent = '';
      $('guide').close();
      try {
        await burn(panel);
      } finally {
        contents.style.height = '';
        done(
          '密信已焚毁',
          'Note burned',
          remaining
            ? '本页内容已清除。领取时链接还可使用 ' + remaining + ' 次。'
            : '本页内容已清除，原链接已失效。',
          remaining
            ? 'This copy was cleared. At opening, ' + remaining + ' more views were available.'
            : 'This copy was cleared and the link has expired.',
        );
      }
    };
    show('reader', tick);
    document.addEventListener('visibilitychange', tick);
    interval = setInterval(tick, 100);
    lifetime.signal.addEventListener(
      'abort',
      () => {
        expired = true;
        clearInterval(interval);
        document.removeEventListener('visibilitychange', tick);
        stopFuse();
      },
      { once: true },
    );
    try {
      stopFuse = startFuse($('fuse'), remainingMs, total);
    } catch {
      // The timer and cleanup must also work without a canvas context.
    }
  }
  $('burn').onclick = () => stopReading?.();

  async function decrypt(password) {
    const { seconds, remaining } = packet;
    const { text, files } =
      version === 2
        ? await unsealBundle(packet, key, password)
        : { text: await unseal(packet, key, password), files: [] };
    if (!lifetime.signal.aborted) read(text, files, seconds, remaining);
  }

  $('unlock').onsubmit = async (event) => {
    event.preventDefault();
    const button = $('unlock').querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    try {
      await decrypt($('passphrase').value);
    } catch {
      $('passphrase').select();
      feedback('密码不正确或链接已损坏，请在此重试。', 'Wrong password or invalid link. Try again here.');
    } finally {
      button.disabled = false;
    }
  };

  lifetime.signal.addEventListener(
    'abort',
    () => {
      packet = key = null;
      $('plain').replaceChildren();
      $('unlock').reset();
    },
    { once: true },
  );
  let id;
  try {
    ({ id, key, version } = await parseFragment(fragment));
  } catch {
    done(
      '链接不完整',
      'Invalid link',
      '请检查是否复制了包含 # 在内的完整链接。',
      'Check that the link includes everything after #.',
    );
    return;
  }
  if (lifetime.signal.aborted) return;

  show('sealed');
  $('open').onclick = async () => {
    if ($('open').disabled) return;
    $('open').disabled = true;
    feedback('正在领取密信…', 'Opening note…');
    try {
      const response = await claim(version, id);
      if (lifetime.signal.aborted) return;
      packet = response;
      history.replaceState(null, '', '/');
      await openEnvelope($('sealed'));
      if (lifetime.signal.aborted) return;
      if (packet.salt !== null) {
        show('unlock');
        $('passphrase').focus();
      } else {
        await decrypt('');
      }
    } catch (error) {
      if (error.message === 'gone') {
        history.replaceState(null, '', '/');
        done(
          '密信已失效',
          'Note unavailable',
          '这封密信已被领取、已过期或不存在。',
          'This note was already claimed, expired or does not exist.',
        );
      } else if (packet) {
        key = packet = null;
        done('无法解密', 'Cannot decrypt', '请向发件人索取新的密信链接。', 'Ask the sender for a new link.');
      } else {
        report(error, 'claim');
        $('open').disabled = false;
      }
    }
  };
}
