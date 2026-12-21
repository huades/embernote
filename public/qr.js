import { validBytes } from './protocol.js';
import { encode } from './vendor/uqr.js';

// The QR contains a decryption secret. Never send it to an image service or
// include a second URL, sender credential or password in its payload.
export function drawQr(canvas, value) {
  canvas.width = 0;
  const fragment = typeof value === 'string' && /^https?:\/\/[^\s/@?#]+\/#([\w-]+)$/.exec(value)?.[1];
  if (!validBytes(fragment, 16)) throw new TypeError('Invalid recipient link');

  const { data, size } = encode(value, { ecc: 'M', boostEcc: true, border: 4 });
  // Whole pixels per module at export resolution, including a four-module
  // quiet zone. CSS can scale the visible canvas independently.
  const unit = Math.ceil(768 / size);
  const side = size * unit;
  canvas.width = canvas.height = side;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, side, side);
  context.fillStyle = '#000';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (data[y][x]) context.fillRect(x * unit, y * unit, unit, unit);
    }
  }
}
