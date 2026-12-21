import { $, tr, done, initUi, lifetime } from './ui.js';
import { setupAttachments } from './attachments.js';
import { compose } from './compose.js';
import { manage } from './management.js';
import { receive } from './reader.js';

const attachments = setupAttachments(tr);
initUi(() => attachments.render());

// Never restore a decrypted note or a sender credential from navigation cache.
window.addEventListener('pagehide', () => {
  lifetime.abort();
  attachments.clear();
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
} else if (location.hash.startsWith('#revoke.')) {
  manage(location.hash.slice(1));
} else if (location.hash) {
  receive(location.hash.slice(1), attachments);
} else {
  compose(attachments);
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
