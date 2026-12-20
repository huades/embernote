const clamp = (x) => Math.max(0, Math.min(1, x));

// A small, smoothly interpolated field. Moving through it keeps the flames
// continuous in time even if the display drops a frame.
function noiseField() {
  const grid = Float32Array.from({ length: 128 * 128 }, () => Math.random() * 2 - 1);
  return (x, y) => {
    const i = Math.floor(x),
      j = Math.floor(y);
    const l = i & 127,
      r = (i + 1) & 127;
    const top = (j & 127) * 128,
      bottom = ((j + 1) & 127) * 128;
    const u = x - i,
      v = y - j;
    const a = grid[top + l] + (grid[top + r] - grid[top + l]) * u * u * (3 - 2 * u);
    const b = grid[bottom + l] + (grid[bottom + r] - grid[bottom + l]) * u * u * (3 - 2 * u);
    return a + (b - a) * v * v * (3 - 2 * v);
  };
}

// Only the narrow band around the burning edge needs a heat calculation.
// Render it at a lower resolution and keep the rim and sparks at full scale.
function makeFlames(width, size, noise) {
  const strip = document.createElement('canvas');
  const w = (strip.width = Math.min(440, Math.ceil(width / 1.6)));
  const h = (strip.height = Math.ceil(size * 1.3));
  const ctx = strip.getContext('2d');
  const heat = ctx.createImageData(w, h);
  const pixels = heat.data;
  return (target, front, base, time) => {
    const top = base - 1.65 * size;
    const height = 2.4 * size;
    pixels.fill(0);
    for (let x = 0; x < w; x++) {
      const px = ((x + 0.5) * width) / w;
      const { y, strength } = front(px);
      if (!strength) continue;
      const u = px / size;
      for (let row = 0; row < h; row++) {
        const rise = (y - top - ((row + 0.5) * height) / h) / size;
        if (rise < -0.13 || rise > 1.18) continue;
        const v = time * 1.65 - rise;
        const curl = u + (0.035 + rise * 0.22) * noise(u * 2.5, v * 3);
        const turbulence =
          0.74 * noise(curl * 5, v * 1.9) + 0.38 * noise(curl * 12, v * 4) + 0.19 * noise(curl * 26, v * 9);
        const t =
          rise < 0
            ? 0.93 + rise * 8.5
            : (0.93 - 1.62 * rise + (0.14 + rise) * turbulence) * clamp((1.18 - rise) * 4);
        if (t <= 0) continue;
        const i = (row * w + x) * 4;
        pixels[i] = 206 + t * 155;
        pixels[i + 1] = 28 + 220 * t * t;
        pixels[i + 2] = 11 + 151 * t ** 4;
        pixels[i + 3] = 255 * strength * clamp(t * 2.2) * clamp(t * 4.6);
      }
    }
    ctx.putImageData(heat, 0, 0);
    target.drawImage(strip, 0, top, width, height);
  };
}

function glowSprite() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d');
  const glow = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
  glow.addColorStop(0, 'rgba(255,139,36,0.68)');
  glow.addColorStop(0.32, 'rgba(255,64,18,0.22)');
  glow.addColorStop(1, 'rgba(233,29,22,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 96, 96);
  return canvas;
}

/** Burn a panel in place. Clear sensitive text before starting the effect.
 * The panel retains its layout and is left with visibility: hidden. */
export async function burn(element, { duration = 2200 } = {}) {
  const clip = element.style.clipPath;
  const canvas = document.createElement('canvas');
  let frame;
  let timer;
  let finish;
  try {
    const { width, height } = element.getBoundingClientRect();
    if (
      !width ||
      !height ||
      !(duration > 0) ||
      document.hidden ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const size = Math.min(115, Math.max(52, width * 0.17), height * 0.45);
    const pad = Math.ceil(size * 1.8);
    const scale = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.ceil((width + pad * 2) * scale);
    canvas.height = Math.ceil((height + pad * 2) * scale);
    canvas.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;max-width:none';
    canvas.style.width = `${width + pad * 2}px`;
    canvas.style.height = `${height + pad * 2}px`;
    canvas.setAttribute('aria-hidden', 'true');
    ctx.setTransform(scale, 0, 0, scale, pad * scale, pad * scale);
    const radius = parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;
    const noise = noiseField();
    const paint = makeFlames(width, size, noise);
    const glow = glowSprite();
    const sparks = [];
    document.body.append(canvas);

    const start = performance.now();
    let last = start;
    function draw(now) {
      const rect = element.getBoundingClientRect();
      const progress = (now - start) / duration;
      if (
        progress >= 1 ||
        !element.isConnected ||
        Math.abs(rect.width - width) > 1 ||
        Math.abs(rect.height - height) > 1
      )
        return finish();
      canvas.style.left = `${rect.left - pad}px`;
      canvas.style.top = `${rect.top - pad}px`;
      ctx.clearRect(-pad, -pad, width + pad * 2, height + pad * 2);
      const dt = Math.min(0.06, (now - last) / 1000);
      const time = (now - start) / 1000;
      last = now;
      const p = clamp(progress / 0.84);
      const base = height + 0.35 * size - p * (height + 0.82 * size);
      function front(x) {
        const u = x / size;
        const y =
          base +
          size *
            (0.26 * noise(u * 0.91, time * 0.8) +
              0.11 * noise(u * 3.4, time * 1.5) +
              0.048 * noise(u * 9, time * 3) +
              0.021 * noise(u * 25, time * 4));
        const dx = Math.max(0, radius - Math.min(x, width - x));
        const inset = radius - Math.sqrt(radius * radius - dx * dx);
        const strength = clamp((Math.min(y, height - y) - inset + 2) / 9);
        return { y, strength };
      }

      // Both the CSS cutout and the incandescent rim follow the same contour.
      const points = ['0 0', '100% 0'];
      const segments = Math.ceil(width / 3);
      ctx.beginPath();
      let active = false;
      for (let i = segments; i >= 0; i--) {
        const x = (width * i) / segments;
        const { y, strength } = front(x);
        points.push(`${x.toFixed(1)}px ${(clamp(y / height) * height).toFixed(1)}px`);
        if (active && strength > 0) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
        active = strength > 0;
        if (active && i % 10 === 0) {
          ctx.globalAlpha = strength * 0.64;
          ctx.drawImage(glow, x - size, y - size * 1.25, size * 2, size * 2);
        }
      }
      element.style.clipPath = `polygon(${points.join(',')})`;
      ctx.globalAlpha = 1;
      paint(ctx, front, base, time);
      ctx.strokeStyle = '#fff4b5';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      for (let i = 0; i < dt * width * 0.27; i++) {
        const x = Math.random() * width;
        const { y, strength } = front(x);
        if (strength)
          sparks.push({
            x,
            y,
            vx: Math.random() * 72 - 36,
            vy: size * (0.6 + Math.random() * 2.7),
            radius: 0.4 + Math.random() * 1.35,
            life: 0.35 + Math.random() * 0.75,
          });
      }
      ctx.fillStyle = '#ffd783';
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.life -= dt;
        if (s.life <= 0) {
          sparks.splice(i, 1);
          continue;
        }
        s.x += dt * (s.vx + 38 * Math.sin(s.y / 17 + time * 3));
        s.y -= dt * s.vy;
        const r = s.radius;
        ctx.globalAlpha = clamp(s.life * 2) * clamp((1 - progress) * 6);
        ctx.drawImage(glow, s.x - r * 6, s.y - r * 6, r * 12, r * 12);
        ctx.fillRect(s.x - r / 2, s.y - r, r, r * 2);
      }
      frame = requestAnimationFrame(draw);
    }

    await new Promise((resolve) => {
      finish = resolve;
      document.addEventListener('visibilitychange', finish);
      timer = setTimeout(finish, duration + 50);
      frame = requestAnimationFrame(draw);
    });
  } finally {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    if (finish) document.removeEventListener('visibilitychange', finish);
    canvas.remove();
    element.style.visibility = 'hidden';
    element.style.clipPath = clip;
  }
}
