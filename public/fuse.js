const clamp = (x) => Math.max(0, Math.min(1, x));
const { sin, cos, PI } = Math;

function gradient(ctx, top, bottom, colors) {
  const g = ctx.createLinearGradient(0, top, 0, bottom);
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
  return g;
}

// Bake the braid and its charred remains once at the display's pixel density.
// The moving ignition point reveals one layer while concealing the other.
function rope(width, height, scale, ash) {
  const layer = document.createElement('canvas');
  layer.width = Math.ceil(width * scale);
  layer.height = Math.ceil(height * scale);
  const ctx = layer.getContext('2d');
  ctx.scale(scale, scale);
  ctx.translate(0, height - 18);
  ctx.lineCap = 'round';
  function stroke(color, weight) {
    ctx.lineWidth = weight;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(9, 0);
  ctx.lineTo(width - 9, 0);
  stroke('#090608c0', ash ? 4 : 10);
  if (ash) {
    for (let x = 8; x < width - 8; x += 1 + Math.random() * 3) {
      const y = Math.random() * 2 - 1;
      ctx.beginPath();
      ctx.moveTo(x - 1, y);
      ctx.lineTo(x + Math.random() * 3, y - Math.random() * 2);
      stroke(Math.random() > 0.5 ? '#423730' : '#322d2d', 1 + Math.random() * 2.8);
      ctx.fillStyle = Math.random() > 0.8 ? '#934726' : '#756258';
      ctx.fillRect(x, y - 2, 1.2, 0.8);
      ctx.fillStyle = '#88797278';
      ctx.fillRect(x + 1, y + (Math.random() - 0.4) * 13, Math.random() * 2, 1);
    }
    return layer;
  }
  stroke('#3d2719', 8);
  const fiber = gradient(ctx, -4, 4, ['#805124', '#ffce7e', '#c08c48', '#83552e', '#3e291c']);
  const count = Math.max(1, Math.round((width - 18) / 6.4));
  const step = (width - 18) / count;
  for (let i = 0; i < count; i++) {
    const x = 9 + i * step;
    // Overlapping bundles, individual flax strands and stray fibers.
    for (const side of [-1, 1]) {
      for (let j = 0; j < 4; j++) {
        const y = (j - 1.5) * 0.7 * side;
        ctx.beginPath();
        ctx.moveTo(x - 1, side * 2.7 + y);
        ctx.bezierCurveTo(x + 1.5, side * 2.9 + y, x + 2, y, x + step - 1, y - side * 0.25);
        if (j === 1) {
          stroke('#402615', 4.7);
          stroke(fiber, 3.7);
        } else stroke(j === 2 ? '#43241491' : '#ffe3a078', 0.5);
      }
    }
    if (Math.random() < 0.55) {
      const side = Math.random() < 0.5 ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(x, side * 3);
      ctx.quadraticCurveTo(x + 2, side * 4, x + 3 + Math.random() * 4, side * (5 + Math.random() * 2));
      stroke('#ebbb695c', 0.55);
    }
  }
  return layer;
}

function glow(ctx, x, y, r) {
  const light = ctx.createRadialGradient(x, y, 0, x, y, r);
  light.addColorStop(0, '#fff2a6');
  light.addColorStop(0.17, '#ff8b25ca');
  light.addColorStop(0.44, '#ff530c58');
  light.addColorStop(1, '#ff341000');
  ctx.fillStyle = light;
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
}

function ignite(ctx, time, surge, reduced, drift) {
  const flicker = reduced ? 0 : sin(time * 24) * 0.08 + cos(time * 39) * 0.06;
  const size = 1 + 0.45 * surge + flicker;
  if (!reduced) {
    // Two thin, translucent plumes with increasing drift and diffusion.
    for (let i = 0; i < 2; i++) {
      ctx.beginPath();
      for (let h = 0; h < 64; h++) {
        const wind = sin(h * 0.15 - time * 3 + i) + 0.45 * cos(h * 0.23 - time * 2.3);
        ctx.lineTo(h * (0.18 * wind + drift * 0.22 - 0.1), -h);
      }
      ctx.strokeStyle = gradient(ctx, -62, -8, ['#b3a89f00', '#d6b69c24', '#e6a67d14']);
      ctx.lineWidth = 3 + i * 3;
      ctx.stroke();
    }
  }
  ctx.globalCompositeOperation = 'lighter';
  glow(ctx, 0, -4, size * 34);
  for (let i = -1; i <= 1; i++) {
    const lean = i * 8 + sin(time * 9 + i) * 3 + drift * 6;
    const h = (i ? 13 : 23) * size * (1 + sin(time * 17 + i * 4) * 0.17);
    const curl = cos(time * 13 + i) * 5;
    ctx.beginPath();
    ctx.moveTo(-5, 2);
    ctx.bezierCurveTo(-10 + lean, -h * 0.44, lean + curl, -h * 0.45, lean, -h);
    ctx.bezierCurveTo(lean + curl + 5, -h * 0.48, 8 + lean, -h * 0.36, 5, 2);
    ctx.fillStyle = gradient(ctx, -h, 3, ['#ff4c0e05', '#ff560b9e', '#ffc441ee', '#fffaad']);
    ctx.fill();
  }
  glow(ctx, 0, 0, 9 * size);
  if (!reduced) {
    // Analytic ballistic paths keep trails aligned across frame rates.
    for (let i = 0; i < 28 + surge * 32; i++) {
      const cycle = i * 2.391 + time * (1.8 + 0.6 * sin(i * 15));
      const age = cycle % 1;
      const seed = i * 13.9 + Math.floor(cycle) * 5.3;
      const angle = sin(seed * 3) * 1.26 + drift * 0.63;
      const speed = (44 + 31 * cos(seed)) * (1 + 0.28 * surge);
      const vx = speed * sin(angle),
        vy = -speed * cos(angle);
      const tail = Math.max(0, age - 0.1);
      ctx.globalAlpha = (1 - age) ** 0.7;
      ctx.beginPath();
      ctx.moveTo(vx * tail, vy * tail + 22 * tail * tail);
      ctx.lineTo(vx * age, vy * age + 22 * age * age);
      ctx.lineWidth = 0.95 + 0.56 * sin(seed * 11);
      ctx.strokeStyle = age < 0.4 ? '#fff198' : age < 0.72 ? '#ffad35' : '#fc5e17';
      ctx.stroke();
    }
  }
}

/** Draw a countdown without maintaining a separate clock. Returns a disposer. */
export function startFuse(canvas, remainingMs, totalMs) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let width, height, scale, braid, ash, frame, timer;
  let last = -Infinity;
  function draw(now) {
    const reduced = motion.matches;
    if (!reduced && now - last < 1000 / 48) {
      frame = requestAnimationFrame(draw);
      return;
    }
    last = now;
    const ms = remainingMs();
    if (ms > 0) {
      if (reduced) timer = setTimeout(() => draw(performance.now()), Math.min(ms, 1000));
      else frame = requestAnimationFrame(draw);
    }
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    if (w < 20 || h < 20) return;
    if (w !== width || h !== height || dpr !== scale) {
      width = w;
      height = h;
      scale = dpr;
      canvas.width = Math.ceil(w * scale);
      canvas.height = Math.ceil(h * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      braid = rope(w, h, scale, false);
      ash = rope(w, h, scale, true);
    }
    const x = 9 + (w - 18) * clamp(1 - ms / totalMs);
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, ms > 0 ? x : w, h);
    ctx.clip();
    ctx.drawImage(ash, 0, 0, w, h);
    ctx.restore();
    if (ms <= 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, 0, w - x, h);
    ctx.clip();
    ctx.drawImage(braid, 0, 0, w, h);
    ctx.restore();
    ctx.save();
    ctx.translate(x, h - 18);
    ctx.lineCap = 'round';
    const drift = clamp(1 - x / 60) - clamp(1 - (w - x) / 60);
    ignite(ctx, reduced ? 0 : now / 1000, clamp(1 - ms / 3000), reduced, drift);
    ctx.restore();
  }
  draw(performance.now());
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };
}
