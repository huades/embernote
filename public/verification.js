import { $, tr, report } from './ui.js';
import { configuration } from './transport.js';

let widget;
let verification;
async function prepareVerification() {
  const { siteKey } = await configuration();
  if (!siteKey) return;
  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.onload = resolve;
    script.onerror = () => reject(new Error('verification_failed'));
    document.head.append(script);
  });
  $('challenge').hidden = false;
  widget = window.turnstile.render('#challenge', {
    sitekey: siteKey,
    theme: document.documentElement.dataset.theme,
    size: 'flexible',
    language: tr('zh-cn', 'en'),
  });
}

export function configure() {
  verification = prepareVerification().catch((error) => {
    verification = null;
    report(error);
    return false;
  });
  return verification;
}

export async function getToken() {
  if ((await (verification || configure())) === false) return false;
  if (widget === undefined) return undefined;
  const token = window.turnstile.getResponse(widget);
  if (!token) throw new Error('turnstile');
  return token;
}
export function finishChallenge(success) {
  if (widget === undefined) return;
  try {
    if (success) window.turnstile.remove(widget);
    else window.turnstile.reset(widget);
  } catch {
    // A widget error must never discard a confirmed share or the draft.
    widget = verification = undefined;
    $('challenge').replaceChildren();
    $('challenge').hidden = true;
  }
}
