import { parseFragment, sealBundle, unsealBundle, unseal } from './crypto.js';
import { burn } from './burn.js';
import { startFuse } from './fuse.js';
import { setupAttachments } from './attachments.js';
import { setupSettings } from './settings.js';

const $ = (id) => document.getElementById(id);
const panel = $('panel');
const message = $('message');
let english = false;
let refreshView = () => {};
const tr = (zh, en) => (english ? en : zh);
const attachments = setupAttachments(tr);
const refreshSettings = setupSettings(tr);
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

function translate() {
  document.documentElement.lang = tr('zh-CN', 'en');
  document.title = tr('烬信 EmberNote · 阅后即焚', 'EmberNote · Burn after reading');
  $('language').setAttribute('aria-label', tr('Switch to English', '切换至中文'));
  for (const update of translations) update();
  refreshSettings();
  attachments.render();
  refreshView();
}

try {
  english = localStorage.getItem('lang') === 'en';
} catch {
  /* Storage is optional. */
}
translate();
$('language').onclick = () => {
  english = !english;
  try {
    localStorage.setItem('lang', english ? 'en' : 'zh');
  } catch {
    /* Private mode. */
  }
  translate();
};
$('help').onclick = () => $('guide').showModal();
$('close').onclick = () => $('guide').close();
$('guide').onclick = (event) => {
  if (event.target === $('guide') && !event.target.matches(':hover')) $('guide').close();
};

function show(id, update = () => {}) {
  for (const el of panel.querySelectorAll(':scope > section, :scope > form')) el.hidden = el.id !== id;
  $('status').textContent = '';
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

function done(zh, en, why, reason) {
  show('gone', () => {
    $('outcome').textContent = tr(zh, en);
    $('reason').textContent = tr(why, reason);
  });
}

async function api(url, body) {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(body ? 120000 : 20000),
  });
  // Static-only deployments can serve the home page for every API request.
  if (!response.headers.get('content-type')?.includes('application/json')) {
    if ([200, 404, 405].includes(response.status)) throw new Error('missing_api');
    throw new Error('unavailable');
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function report(error) {
  if (error.message === 'too_large' || error instanceof RangeError) {
    $('status').textContent = tr(
      '密信过大，请减少内容或附件。',
      'Note too large. Remove some text or files.',
    );
    return;
  }
  if (error.message === 'Invalid file name' || error.name === 'NotReadableError') {
    $('status').textContent = tr(
      '文件无法读取，请检查文件名并重新选择。',
      'Check the file name and select the file again.',
    );
    return;
  }
  if (error.message === 'missing_api') {
    $('status').textContent = tr(
      '密信接口未部署。请从仓库根目录部署完整的 Worker，不能只发布 public 静态文件。',
      'The note API is missing. Deploy the full Worker from the repository root, including its API.',
    );
    return;
  }
  if (error.message === 'missing_db') {
    $('status').textContent = tr(
      '缺少密信存储。请检查 Workers 部署配置中的 NOTES，或 Pages 的 D1 绑定 DB。',
      'Missing storage. Check the Worker NOTES configuration or the Pages D1 binding DB.',
    );
    return;
  }
  $('status').textContent =
    error.message === 'turnstile'
      ? tr('请完成人机验证后重试。', 'Please complete the verification and try again.')
      : tr(
          '服务暂时不可用，请检查网络或站点配置后重试。',
          'Service unavailable. Check your connection or site settings and try again.',
        );
}

let widget;
let verification;
async function prepareVerification() {
  const { siteKey } = await api('/api/config');
  if (!siteKey) return;
  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  });
  $('challenge').hidden = false;
  widget = window.turnstile.render('#challenge', {
    sitekey: siteKey,
    theme: 'dark',
    size: 'flexible',
    language: tr('zh-cn', 'en'),
  });
}

function configure() {
  verification = prepareVerification().catch((error) => {
    verification = null;
    report(error);
    return false;
  });
  return verification;
}

function share({ expiresAt }, fragment, views, seconds, locked) {
  $('link').value = location.origin + '/#' + fragment;
  $('separate').hidden = !locked;
  show('share', () => {
    const deadline = new Date(expiresAt).toLocaleString(tr('zh-CN', 'en'), {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    $('summary').textContent = tr(
      '可领取 ' + views + ' 次，阅读 ' + seconds + ' 秒后焚毁。' + deadline + ' 到期。',
      views + (views === 1 ? ' view' : ' views') + ' · ' + seconds + 's per view · Expires ' + deadline,
    );
  });
}

$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('link').value);
    $('status').textContent = tr('链接已复制', 'Link copied');
  } catch {
    $('link').select();
    $('status').textContent = tr('已选中链接，请手动复制。', 'Link selected. Please copy it manually.');
  }
};
$('link').onclick = () => $('link').select();
message.oninput = () => {
  $('length').textContent = message.value.length;
  message.setCustomValidity('');
};
$('protect').onchange = () => {
  const enabled = $('protect').checked;
  $('password').hidden = $('password').disabled = !enabled;
  if (enabled) $('password').focus();
  else $('password').value = '';
};

$('compose').onsubmit = async (event) => {
  event.preventDefault();
  if ($('generate').disabled) return;
  if (!message.value.trim() && !attachments.draft.length) {
    message.setCustomValidity(tr('请写下内容或添加附件。', 'Enter a note or add a file.'));
    message.reportValidity();
    return;
  }
  $('status').textContent = '';
  const controls = [...$('compose').elements].filter((el) => !el.disabled);
  for (const el of controls) el.disabled = true;
  try {
    if ((await (verification || configure())) === false) return;
    const token = widget === undefined ? undefined : window.turnstile.getResponse(widget);
    if (widget !== undefined && !token) throw new Error('turnstile');
    const views = Number($('views').value);
    const seconds = Number($('seconds').value);
    $('status').textContent = tr('正在加密…', 'Encrypting…');
    const { fragment, ...payload } = await sealBundle(message.value, attachments.draft, $('password').value);
    $('status').textContent = tr('正在上传密文…', 'Uploading encrypted note…');
    const result = await api('/api/v2/notes', {
      ...payload,
      ttl: Number($('ttl').value),
      views,
      seconds,
      token,
    });
    if (disposed) return;
    if (result.id !== payload.id) throw new Error('invalid_response');
    const locked = $('protect').checked;
    $('compose').reset();
    attachments.clear();
    if (widget !== undefined) window.turnstile.remove(widget);
    share(result, fragment, views, seconds, locked);
  } catch (error) {
    report(error);
    if (widget !== undefined) window.turnstile.reset(widget);
  } finally {
    for (const el of controls) el.disabled = false;
  }
};

let key;
let version;
let packet;
let stopReading;
let disposed = false;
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
  const remainingMs = () => Math.max(0, Math.min(deadline - Date.now(), total - (performance.now() - start)));
  let stopFuse = () => {};
  let interval;
  function tick() {
    const left = Math.ceil(remainingMs() / 1000);
    $('timer').textContent = tr(left + ' 秒后焚毁', 'Burns in ' + left + 's');
    $('timer').classList.toggle('urgent', left <= 3);
    if ($('preview').open) $('previewTimer').textContent = $('timer').textContent;
    if (!left) stopReading?.();
  }
  stopReading = async () => {
    stopReading = null;
    clearInterval(interval);
    document.removeEventListener('visibilitychange', tick);
    refreshView = () => {};
    $('plain').replaceChildren();
    attachments.clear();
    stopFuse();
    $('burn').disabled = true;
    $('timer').textContent = '';
    $('guide').close();
    try {
      await burn(panel);
    } finally {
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
  if (!disposed) read(text, files, seconds, remaining);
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
    $('status').textContent = tr(
      '密码不正确或链接已损坏，请在此重试。',
      'Wrong password or invalid link. Try again here.',
    );
  } finally {
    button.disabled = false;
  }
};

async function receive(fragment) {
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
  if (disposed) return;
  const endpoint = version === 2 ? '/api/v2/notes/' : '/api/notes/';
  show('sealed');
  $('open').onclick = async () => {
    if ($('open').disabled) return;
    $('open').disabled = true;
    $('status').textContent = tr('正在领取密信…', 'Opening note…');
    try {
      const response = await api(endpoint + id + '/open', {});
      if (disposed) return;
      packet = response;
      history.replaceState(null, '', '/');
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
        report(error);
        $('open').disabled = false;
      }
    }
  };
}

// Never restore a decrypted note from the browser's back/forward cache.
window.addEventListener('pagehide', () => {
  disposed = true;
  packet = key = null;
  $('plain').replaceChildren();
  attachments.clear();
  $('link').value = '';
  $('compose').reset();
  $('unlock').reset();
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
window.addEventListener('hashchange', () => location.reload());

if (!window.crypto?.subtle || !window.isSecureContext) {
  done(
    '需要安全连接',
    'Secure context required',
    '请使用 HTTPS 或本机回环地址。',
    'Use HTTPS or a local loopback address.',
  );
} else if (location.hash) {
  receive(location.hash.slice(1));
} else {
  show('compose');
  configure();
}

if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  for (let i = 0; i < 36; i++) {
    const spark = document.createElement('i');
    spark.style.left = Math.random() * 94 + 2 + '%';
    spark.style.top = Math.random() * 78 + 23 + '%';
    spark.style.animationDelay = -Math.random() * 8 + 's';
    spark.style.animationDuration = 4 + Math.random() * 4 + 's';
    $('sparks').append(spark);
  }
}
