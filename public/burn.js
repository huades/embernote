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
    const top = base - 1.88 * size;
    const height = 2.72 * size;
    pixels.fill(0);
    for (let x = 0; x < w; x++) {
      const px = ((x + 0.5) * width) / w;
      const { y, strength } = front(px);
      if (!strength) continue;
      const u = px / size;
      const wisps = noise(u * 2.6, time * 1.8);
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
            : (0.94 - (1.68 - 0.52 * wisps) * rise + (0.12 + rise) * turbulence) * clamp((1.18 - rise) * 4);
        if (t <= 0) continue;
        const i = (row * w + x) * 4;
        pixels[i] = 193 + t * 169;
        pixels[i + 1] = 29 + 225 * t * t;
        pixels[i + 2] = 8 + 160 * t ** 4;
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

// Transient, aria-hidden canvas shared by the opening and burning effects.
// The painter only receives geometry and a clock. No screenshots or DOM text.
export async function playEffect(element, duration, prepare) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const { width, height } = element.getBoundingClientRect();
  if (!width || !height || duration <= 0 || document.hidden || motion.matches) return;

  const canvas = document.createElement('canvas');
  const controller = new AbortController();
  const { signal } = controller;
  let frame, timer;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { pad = 0, draw } = prepare(width, height);
    const scale = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.ceil((width + pad * 2) * scale);
    canvas.height = Math.ceil((height + pad * 2) * scale);
    canvas.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;max-width:none';
    canvas.style.width = `${width + pad * 2}px`;
    canvas.style.height = `${height + pad * 2}px`;
    canvas.setAttribute('aria-hidden', 'true');
    ctx.setTransform(scale, 0, 0, scale, pad * scale, pad * scale);
    document.body.append(canvas);
    const start = performance.now();
    let last = start;
    await new Promise((resolve) => {
      function step(now) {
        const rect = element.getBoundingClientRect();
        const progress = clamp((now - start) / duration);
        if (
          progress >= 1 ||
          !element.isConnected ||
          Math.abs(rect.width - width) > 1 ||
          Math.abs(rect.height - height) > 1
        )
          return resolve();
        canvas.style.left = `${rect.left - pad}px`;
        canvas.style.top = `${rect.top - pad}px`;
        ctx.clearRect(-pad, -pad, width + pad * 2, height + pad * 2);
        ctx.save();
        try {
          draw(ctx, progress, (now - start) / 1000, Math.min(0.06, Math.max(0, (now - last) / 1000)));
        } catch {
          return resolve();
        }
        ctx.restore();
        last = now;
        frame = requestAnimationFrame(step);
      }
      document.addEventListener('visibilitychange', resolve, { signal });
      window.addEventListener('pagehide', resolve, { signal });
      motion.addEventListener('change', resolve, { signal });
      timer = setTimeout(resolve, duration + 50);
      frame = requestAnimationFrame(step);
    });
  } catch {
    // Visual effects are optional, even when a canvas context is unavailable.
  } finally {
    controller.abort();
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    canvas.remove();
  }
}

// A mix of bright rising sparks and heavier tumbling flakes. Accumulate
// fractional particles rather than emitting an extra one every frame.
function makeEmbers(width, size, glow) {
  const embers = [];
  let pending = 0;
  return (ctx, front, progress, time, dt) => {
    pending += width * 0.32 * dt;
    while (pending >= 1) {
      pending--;
      const x = Math.random() * width;
      const { y, strength } = front(x);
      if (Math.random() >= strength) continue;
      const flake = Math.random() < 0.23;
      embers.push({
        x,
        y,
        flake,
        vx: Math.random() * 110 - 55,
        vy: -size * (flake ? 0.85 : 1.8 + Math.random() * 3),
        angle: Math.random() * Math.PI * 2,
        radius: (flake ? 1.8 : 0.5) + Math.random() * 1.1,
        life: 0.4 + Math.random() * 0.58,
      });
    }
    for (let i = embers.length - 1; i >= 0; i--) {
      const e = embers[i];
      e.life -= dt;
      if (e.life <= 0) {
        embers.splice(i, 1);
        continue;
      }
      e.x += dt * (e.vx + 37 * Math.sin(e.y / 20 + time * 3));
      e.vy += dt * size * (e.flake ? 4 : 0.75);
      e.y += dt * e.vy;
      const r = e.radius;
      ctx.globalAlpha = clamp(e.life * 2.5) * clamp((1 - progress) * 5);
      if (e.flake) {
        e.angle += dt * 6;
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.rotate(e.angle);
        ctx.fillStyle = e.life > 0.44 ? '#a5461e' : '#766053';
        ctx.fillRect(-r, -r / 2, r * 2, r * Math.cos(e.angle));
        ctx.restore();
      } else {
        ctx.drawImage(glow, e.x - r * 6, e.y - r * 6, r * 12, r * 12);
        ctx.fillStyle = e.life > 0.45 ? '#fff1ab' : '#ff8039';
        ctx.fillRect(e.x - r / 2, e.y - r, r, r * 2);
      }
    }
  };
}

// The fuse finishes at the lower right. Let that corner ignite first, then
// let the flame spread across the paper before working its way upward.
function burningPaper(width, height, radius) {
  const size = Math.min(115, Math.max(52, width * 0.17), height * 0.45);
  const noise = noiseField();
  const paint = makeFlames(width, size, noise);
  const glow = glowSprite();
  const emit = makeEmbers(width, size, glow);
  const segments = Math.ceil(width / 2);
  function draw(ctx, progress, time, dt) {
    const p = clamp(progress / 0.84);
    const base = height + 0.42 * size - p * (height + 0.98 * size);
    const tilt = 0.9 * clamp(1 - p * 1.6);
    function front(x) {
      const u = x / size;
      const y =
        base +
        size *
          (tilt * (0.5 - x / width) +
            0.24 * noise(u * 0.91, time * 0.8) +
            0.095 * noise(u * 3.4, time * 1.5) +
            0.055 * noise(u * 9, time * 3) +
            0.028 * noise(u * 25, time * 4));
      const dx = Math.max(0, radius - Math.min(x, width - x));
      const inset = radius - Math.sqrt(radius * radius - dx * dx);
      return { y, strength: clamp((Math.min(y, height - y) - inset + 2) / 9) };
    }
    const points = ['0 0', '100% 0'];
    let active = false;
    ctx.beginPath();
    for (let i = segments; i >= 0; i--) {
      const x = (width * i) / segments;
      const { y, strength } = front(x);
      points.push(`${x.toFixed(1)}px ${(clamp(y / height) * height).toFixed(1)}px`);
      if (active && strength > 0) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
      active = strength > 0;
      if (active && i % 14 === 0) {
        ctx.globalAlpha = strength * 0.62;
        ctx.drawImage(glow, x - size, y - size * 1.25, size * 2, size * 2);
      }
    }
    ctx.globalAlpha = 1;
    // Layer a dark, charred margin below a thin, hot edge. The clipping
    // polygon shares these coordinates to avoid gaps on a moving card.
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#150d0bb0';
    ctx.lineWidth = 11;
    ctx.stroke();
    paint(ctx, front, base, time);
    ctx.strokeStyle = '#c1430a77';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = '#fff2ab';
    ctx.lineWidth = 1.35;
    ctx.stroke();
    emit(ctx, front, progress, time, dt);
    return `polygon(${points.join(',')})`;
  }
  return { pad: Math.ceil(size * 2), draw };
}

/** Caller clears note contents before the effect. Keep layout until the next view. */
export async function burn(element, { duration = 2200 } = {}) {
  const clip = element.style.clipPath;
  try {
    await playEffect(element, duration, (width, height) => {
      const radius = parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;
      const { pad, draw } = burningPaper(width, height, radius);
      return {
        pad,
        draw: (...args) => {
          element.style.clipPath = draw(...args);
        },
      };
    });
  } finally {
    element.style.visibility = 'hidden';
    element.style.clipPath = clip;
  }
}
