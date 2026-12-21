import { BINARY, META_HEADER, MAX_CIPHER_BYTES, validBytes, inRange, policies } from './protocol.js';

export class TransferError extends Error {
  constructor(code, retryAfter = 0) {
    super(code);
    this.retryAfter = retryAfter;
  }
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new TransferError('invalid_response');
  }
}

function checkResponse(status, type, body, retry) {
  if (status === 429) throw new TransferError('rate_limited', Math.max(0, Math.ceil(Number(retry) || 0)));
  if (status === 413) throw new TransferError('too_large');
  if (!type?.includes('application/json')) {
    if ([200, 404, 405].includes(status)) throw new TransferError('missing_api');
    throw new TransferError('unavailable');
  }
  const data = parseJson(body);
  if (status < 200 || status >= 300) throw new TransferError(data?.error || 'unavailable');
  return data;
}

function validatePacket(meta) {
  if (
    !validBytes(meta?.iv, 12) ||
    !(meta.salt === null || validBytes(meta.salt, 16)) ||
    !inRange(meta.seconds, policies.seconds) ||
    !inRange(meta.remaining, { min: 0, max: policies.views.max - 1 }) ||
    !(meta.ciphertext instanceof Uint8Array
      ? meta.ciphertext.byteLength >= 17 && meta.ciphertext.byteLength <= MAX_CIPHER_BYTES
      : validBytes(meta.ciphertext, 17, MAX_CIPHER_BYTES))
  ) {
    throw new TransferError('invalid_response');
  }
  return meta;
}

// A claim consumes a view. There is deliberately no automatic retry.
async function request(url, body) {
  try {
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(body ? 120000 : 20000),
      cache: 'no-store',
      redirect: 'error',
    });
    const type = response.headers.get('Content-Type');
    if (response.ok && type?.split(';')[0] === BINARY) {
      const meta = parseJson(response.headers.get(META_HEADER));
      return { ...meta, ciphertext: new Uint8Array(await response.arrayBuffer()) };
    }
    return checkResponse(response.status, type, await response.text(), response.headers.get('Retry-After'));
  } catch (error) {
    if (error instanceof TransferError) throw error;
    throw new TransferError(error.name === 'TimeoutError' ? 'timeout' : 'network');
  }
}

export async function configuration() {
  const config = await request('/api/config');
  if (typeof config?.siteKey !== 'string') throw new TransferError('invalid_response');
  return config;
}
export async function claim(version, id) {
  const path = version === 1 ? '/api/notes/' : '/api/v3/notes/';
  return validatePacket(await request(path + id + '/open', {}));
}
export const revoke = ({ id, secret }) => request('/api/v3/notes/' + id + '/revoke', { secret });
export async function inspectNote({ id, secret }) {
  const status = await request('/api/v3/notes/' + id + '/status', { secret });
  if (
    !inRange(status?.views, policies.views) ||
    !inRange(status.remaining, { min: 1, max: status.views }) ||
    !Number.isSafeInteger(status.expiresAt)
  )
    throw new TransferError('invalid_response');
  return status;
}

// XMLHttpRequest provides actual upload byte counts. Its upload 'load' event
// finishes before the server has acknowledged persistence.
export function upload(metadata, bytes, onProgress, signal) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    if (signal.aborted) return reject(new TransferError('cancelled'));
    xhr.open('POST', '/api/v3/notes');
    xhr.timeout = 120000;
    xhr.setRequestHeader('Content-Type', BINARY);
    xhr.setRequestHeader(META_HEADER, JSON.stringify(metadata));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total)
        onProgress('upload', Math.floor((100 * event.loaded) / event.total));
    };
    xhr.upload.onload = () => onProgress('confirm', 100);
    xhr.onerror = () => reject(new TransferError('network'));
    xhr.ontimeout = () => reject(new TransferError('timeout'));
    xhr.onabort = () => reject(new TransferError('cancelled'));
    xhr.onloadend = () => signal.removeEventListener('abort', abort);
    xhr.onload = () => {
      try {
        const data = checkResponse(
          xhr.status,
          xhr.getResponseHeader('Content-Type'),
          xhr.responseText,
          xhr.getResponseHeader('Retry-After'),
        );
        if (data?.id !== metadata.id || !Number.isSafeInteger(data.expiresAt))
          throw new TransferError('invalid_response');
        resolve(data);
      } catch (error) {
        reject(error);
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    onProgress('upload', 0);
    xhr.send(bytes);
  });
}

const hints = {
  too_large: ['密信过大，请减少内容或附件。', 'Note too large. Remove some text or files.'],
  file: ['文件无法读取，请检查文件名并重新选择。', 'Check the file name and select the file again.'],
  missing_api: [
    '密信接口未部署，请从仓库根目录部署完整项目。',
    'The note API is missing. Deploy from the repository root.',
  ],
  missing_db: [
    '缺少密信存储，请检查 Worker 的 NOTES 或 Pages 的 DB 绑定。',
    'Check the Worker NOTES or Pages DB storage binding.',
  ],
  turnstile: ['请完成人机验证后重试。', 'Please complete the verification and try again.'],
  verification_config: [
    '人机验证配置不完整，请核对站点密钥和私密密钥。',
    'Check both Turnstile keys in the deployment settings.',
  ],
  verification_failed: ['人机验证暂时不可用，请稍后重试。', 'Verification is unavailable. Try again later.'],
  invalid: ['数据格式无效，请核对内容和阅读设置。', 'Check your note and its reading settings.'],
  network: ['网络连接中断，请检查网络后重试。', 'Connection interrupted. Check your network and try again.'],
  timeout: ['请求超时，请确认网络连接。', 'Request timed out. Check your connection.'],
  unavailable: ['服务暂时不可用，请稍后再试。', 'The service is temporarily unavailable. Try again later.'],
  storage: ['密信存储暂时不可用，请稍后重试。', 'Note storage is temporarily unavailable. Try again later.'],
  invalid_response: [
    '站点返回的数据异常，请核对部署版本。',
    'Unexpected response. Check the deployment version.',
  ],
};

export function errorText(error, action, tr) {
  let code = error.message;
  if (code === 'rate_limited') {
    const wait = error.retryAfter;
    return wait
      ? tr(
          '操作过于频繁，请在 ' + wait + ' 秒后再试。',
          'Too many requests. Try again in ' + wait + 's.',
          'リクエストが多すぎます。' + wait + '秒後にもう一度お試しください。',
        )
      : tr('请求已达上限，请稍后再试。', 'Request limit reached. Try again later.');
  }
  if (error.name === 'NotReadableError' || code === 'Invalid file name' || error.name === 'NotFoundError')
    code = 'file';
  if (error instanceof RangeError) code = 'too_large';
  if (
    action === 'claim' &&
    ['timeout', 'network', 'unavailable', 'storage', 'invalid_response'].includes(code)
  ) {
    return tr(
      '未能确认领取结果，可能已消耗一次阅读机会。再次确认会尝试重新领取。',
      'The claim could not be confirmed. A view may have been used. Opening again will request another view.',
    );
  }
  if (action === 'revoke' && ['network', 'timeout', 'invalid_response'].includes(code)) {
    return tr(
      '未能确认销毁结果。请保留管理链接，稍后再试。',
      'Revocation could not be confirmed. Keep the private link and try again later.',
    );
  }
  if (action === 'upload' && ['network', 'timeout', 'invalid_response'].includes(code)) {
    return tr(
      '未收到保存确认，密文可能保留到过期。草稿仍在，重试将创建新链接。',
      'No confirmation. Encrypted data may remain until expiry. Your draft is here. Retrying creates a new link.',
    );
  }
  return tr(...(Object.hasOwn(hints, code) ? hints[code] : hints.unavailable));
}
