import { playEffect } from './burn.js';

const sweep = (start, end, t) => {
  const x = Math.min(1, Math.max(0, (t - start) / (end - start)));
  return x * x * (3 - 2 * x);
};

// All shapes are decorative. No text, metadata or attachment is drawn here.
function envelope(ctx, t) {
  const lift = sweep(0.1, 0.62, t);
  const rise = sweep(0.42, 0.94, t);
  const tip = 55 * Math.cos(Math.PI * lift);
  const glow = ctx.createRadialGradient(0, 0, 3, 0, 0, 135);
  glow.addColorStop(0, '#ffb950a8');
  glow.addColorStop(0.49, '#ff631f32');
  glow.addColorStop(1, '#ff640000');
  ctx.fillStyle = glow;
  ctx.fillRect(-135, -135, 270, 270);
  ctx.rotate(-0.08 * (1 - rise));
  ctx.translate(0, -43 + 34 * lift + 10 * rise);
  const shade = (top, bottom, a, b) => {
    const gradient = ctx.createLinearGradient(0, top, 0, bottom);
    gradient.addColorStop(0, a);
    gradient.addColorStop(1, b);
    return gradient;
  };
  const fold = (color, x, y, x2, y2, x3, y3) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x3, y3);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  };
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = '#f2a65e';
  ctx.fillStyle = '#321910';
  ctx.fillRect(-77, 0, 154, 91);
  // Draw the flap behind the note once it has rotated past the hinge.
  if (tip < 0) fold(shade(tip, 0, '#72341c', '#26130f'), -77, 0, 77, 0, 0, tip);
  const y = 10 - 78 * rise;
  ctx.fillStyle = shade(y, y + 90, '#fff6d7', '#ffae63');
  ctx.fillRect(-65, y, 130, 80);
  ctx.fillStyle = '#ad582e80';
  for (let i = 0; i < 3; i++) ctx.fillRect(-47, y + 18 + 13 * i, i === 2 ? 58 : 94, 3);
  ctx.strokeStyle = '#dc8b52';
  const side = shade(0, 91, '#523226', '#261b20');
  fold(side, -77, 0, 0, 50, -77, 91);
  fold(side, 77, 0, 0, 50, 77, 91);
  fold(shade(39, 91, '#653723', '#2b1e20'), -77, 91, 0, 39, 77, 91);
  if (tip > 0) {
    ctx.strokeStyle = '#ffc18d';
    fold(shade(0, tip, '#4c2b22', '#211819'), -77, 0, 77, 0, 0, tip);
    ctx.translate(0, tip * 0.87);
    ctx.scale(1, tip / 55);
    const wax = ctx.createRadialGradient(-6, -8, 1, 0, 0, 17);
    wax.addColorStop(0, '#ff9d48');
    wax.addColorStop(0.6, '#da3917');
    wax.addColorStop(1, '#841610');
    ctx.fillStyle = wax;
    ctx.beginPath();
    ctx.arc(0, 0, 16, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffe3a3';
    ctx.beginPath();
    ctx.moveTo(-2, -9);
    ctx.bezierCurveTo(1, -2, -11, 1, -3, 7);
    ctx.bezierCurveTo(-4, 4, 2, 2, 1, -1);
    ctx.bezierCurveTo(5, 1, 3, 6, 2, 7);
    ctx.bezierCurveTo(10, 4, 6, -4, -2, -9);
    ctx.fill();
  }
}

/** Wait for the seal to lift before starting the reader's countdown. */
export async function openEnvelope(element) {
  const original = element.style.opacity;
  try {
    await playEffect(element, 540, (width, height) => ({
      pad: 36,
      draw(ctx, progress) {
        const visible = sweep(0, 0.16, progress);
        element.style.opacity = String(1 - visible);
        ctx.globalAlpha = visible * (1 - sweep(0.82, 1, progress));
        ctx.translate(width / 2, height / 2);
        const zoom = 0.73 + 0.27 * visible + 0.12 * sweep(0.76, 1, progress);
        const scale = zoom * Math.min(width / 250, height / 225, 1.25);
        ctx.scale(scale, scale);
        envelope(ctx, progress);
      },
    }));
  } finally {
    element.style.opacity = original;
  }
}
