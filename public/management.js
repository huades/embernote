import { $, tr, show, done, report, feedback, lifetime } from './ui.js';
import { parseManager } from './crypto.js';
import { revoke, inspectNote } from './transport.js';

// Only an explicit press sends the private capability to the API. A snapshot
// records claims, never whether the recipient decrypted or read a note.
export function senderControls(fragment, initial, cleanup = () => {}) {
  const credentials = parseManager(fragment);
  const summary = $(initial ? 'summary' : 'managementSummary');
  const expiry = $(initial ? 'expiry' : 'managementExpiry');
  const refresh = $(initial ? 'refreshStatus' : 'manageRefresh');
  const remove = $(initial ? 'revoke' : 'manageRevoke');
  const dialog = $('revokeDialog');
  const confirm = $('confirmRevoke');
  let snapshot = initial;
  let interval;
  function showTime() {
    if (!snapshot) return;
    const seconds = Math.max(0, Math.ceil((snapshot.expiresAt - Date.now()) / 1000));
    const hours = Math.floor(seconds / 3600);
    const clock = [hours, Math.floor(seconds / 60) % 60, seconds % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':');
    expiry.textContent = seconds
      ? tr('有效期剩余 ', 'Expires in ', '有効期限まで ') + clock + ' · ' + expiry.title
      : tr(
          '有效期已结束，请刷新确认。',
          'Time is up. Refresh to confirm.',
          '期限が切れました。更新して確認してください。',
        );
    if (!seconds) clearInterval(interval);
  }
  function render() {
    if (!snapshot) return;
    summary.hidden = expiry.hidden = false;
    const { views, remaining, expiresAt } = snapshot;
    const count = views - remaining;
    summary.textContent =
      tr(
        '已领取 ' + count + ' 次 · 剩余 ' + remaining + ' 次',
        'Claimed ' + count + ' · ' + remaining + ' remaining',
        '受取済み ' + count + ' 回 · 残り ' + remaining + ' 回',
      ) +
      (initial
        ? tr(
            ' · 每次 ' + initial.seconds + ' 秒',
            ' · ' + initial.seconds + 's per view',
            ' · 各' + initial.seconds + '秒',
          )
        : '');
    expiry.title = new Date(expiresAt).toLocaleString(document.documentElement.lang, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    clearInterval(interval);
    interval = setInterval(showTime, 1000);
    showTime();
  }
  function dispose() {
    clearInterval(interval);
    snapshot = null;
    refresh.onclick = remove.onclick = confirm.onclick = null;
    cleanup();
    lifetime.signal.removeEventListener('abort', dispose);
  }
  function finish(revoked) {
    dispose();
    history.replaceState(null, '', '/');
    if (revoked) {
      done(
        '密信已销毁',
        'Note revoked',
        '剩余阅读机会已取消，原链接无法再领取。',
        'No more copies can be claimed with the original link.',
      );
    } else {
      done(
        '管理链接已失效',
        'Management link unavailable',
        '密信已领完、已过期、已销毁，或管理链接无效。',
        'The note is no longer available or this link is invalid.',
      );
    }
  }
  async function submit(deleting) {
    if (refresh.disabled || lifetime.signal.aborted) return;
    refresh.disabled = remove.disabled = confirm.disabled = true;
    if (deleting) feedback('正在销毁…', 'Revoking access…');
    else feedback('正在查询…', 'Checking status…');
    try {
      if (deleting) {
        const result = await revoke(credentials);
        if (!lifetime.signal.aborted) {
          if (result?.revoked !== true) throw new Error('invalid_response');
          finish(true);
        }
      } else {
        const result = await inspectNote(credentials);
        if (lifetime.signal.aborted) return;
        snapshot = result;
        render();
        feedback('已更新领取状态。', 'Status updated.');
      }
    } catch (error) {
      if (lifetime.signal.aborted) return;
      if (error.message === 'gone') finish(false);
      else report(error, deleting ? 'revoke' : 'status');
    } finally {
      refresh.disabled = remove.disabled = confirm.disabled = false;
    }
  }
  refresh.onclick = () => submit(false);
  remove.onclick = () => dialog.showModal();
  $('keep').onclick = () => dialog.close();
  confirm.onclick = () => {
    dialog.close();
    return submit(true);
  };
  lifetime.signal.addEventListener('abort', dispose, { once: true });
  return render;
}

export function manage(fragment) {
  try {
    show('manage', senderControls(fragment));
  } catch {
    done(
      '管理链接不完整',
      'Invalid management link',
      '请使用发件时保存的完整管理链接。',
      'Use the complete private link saved when sending the note.',
    );
  }
}
