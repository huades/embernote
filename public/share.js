import { $, show, feedback, lifetime } from './ui.js';
import { senderControls } from './management.js';
import { drawQr } from './qr.js';

let copyId = 0;
function hidePrivateLink() {
  copyId++;
  $('privateLink').value = '';
  $('privateLink').hidden = true;
}

function clearLinks() {
  $('link').value = '';
  hidePrivateLink();
  $('qrDialog').close();
  $('largeQr').width = 0;
  $('qr').width = 0;
  $('copyManager').onclick = null;
  $('copy').onclick = null;
  $('saveQr').onclick = null;
  $('zoomQr').onclick = null;
  $('nativeShare').onclick = $('copyGenerated').onclick = null;
}

async function copy(value, input, zh, en) {
  hidePrivateLink();
  const current = copyId;
  const active = () => !lifetime.signal.aborted && !$('share').hidden && current === copyId;
  try {
    await navigator.clipboard.writeText(value);
    if (active()) feedback(zh, en);
  } catch {
    if (!active()) return;
    input.value = value;
    input.hidden = false;
    input.focus();
    input.select();
    feedback('已选中，请手动复制。', 'Selected. Copy it manually.');
  }
}

function saveQr() {
  $('qr').toBlob((blob) => {
    if (!blob || lifetime.signal.aborted || $('share').hidden) return;
    const link = document.createElement('a');
    link.download = 'embernote.png';
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  });
}

export function share({ recipient, manager, expiresAt, views, seconds, locked, generated }) {
  const prefix = location.origin + '/#';
  const link = $('link');
  link.value = prefix + recipient;
  link.onclick = () => link.select();
  $('separate').hidden = !locked;
  $('privateLink').onblur = hidePrivateLink;
  $('copy').onclick = () => copy(link.value, link, '收件链接已复制', 'Recipient link copied');
  $('copyManager').onclick = () =>
    copy(
      prefix + manager,
      $('privateLink'),
      '管理链接已复制，请自行保管。',
      'Management link copied. Keep it private.',
    );
  $('copyGenerated').hidden = !generated;
  if (generated)
    $('copyGenerated').onclick = () =>
      copy(generated, $('privateLink'), '密码已复制，请单独发送。', 'Password copied. Send it separately.');
  const native = $('nativeShare');
  native.hidden = typeof navigator.share !== 'function';
  native.onclick = async () => {
    hidePrivateLink();
    const data = { url: link.value };
    try {
      if (!navigator.canShare || navigator.canShare(data)) {
        await navigator.share(data);
        return;
      }
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
    if (!$('share').hidden && !lifetime.signal.aborted) $('copy').click();
  };
  const render = senderControls(manager, { views, remaining: views, seconds, expiresAt }, clearLinks);
  show('share', render);
  try {
    drawQr($('qr'), link.value);
    $('saveQr').onclick = saveQr;
    $('zoomQr').onclick = () => {
      hidePrivateLink();
      const original = $('qr');
      const enlarged = $('largeQr');
      enlarged.width = enlarged.height = original.width;
      enlarged.getContext('2d').drawImage(original, 0, 0);
      $('qrDialog').showModal();
    };
    $('closeQr').onclick = () => $('qrDialog').close();
    $('qrDialog').onclose = () => {
      $('largeQr').width = 0;
    };
  } catch {
    // A disabled canvas should never strand the user after a successful upload.
    $('qrPanel').hidden = true;
    feedback('无法生成二维码，请直接复制收件链接。', 'QR code unavailable. Copy the recipient link instead.');
  }
}
