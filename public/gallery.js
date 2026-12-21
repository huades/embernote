const $ = (id) => document.getElementById(id);
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
const maxZoom = 5;

// Pointer coordinates are relative to the center of the viewport, which is
// also the image's transform origin. Two pointers use their moving midpoint.
function gestures(stage, image, move, update) {
  const pointers = new Map();
  let scale = 1;
  let x = 0;
  let y = 0;
  let start;
  let tap;
  let displayedScale;

  function paint() {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    const ratio = image.naturalWidth / image.naturalHeight || 1;
    const dx = Math.max(0, (Math.min(w, h * ratio) * scale - w) / 2);
    const dy = Math.max(0, (Math.min(h, w / ratio) * scale - h) / 2);
    x = clamp(x, -dx, dx);
    y = clamp(y, -dy, dy);
    image.style.transform = scale === 1 ? '' : `translate(${x}px, ${y}px) scale(${scale})`;
    if (scale !== displayedScale) {
      displayedScale = scale;
      stage.classList.toggle('zoomed', scale > 1);
      update(scale);
    }
  }

  function zoom(next, cx = 0, cy = 0) {
    const target = clamp(next, 1, maxZoom);
    x = cx + ((x - cx) * target) / scale;
    y = cy + ((y - cy) * target) / scale;
    scale = target;
    paint();
  }

  function reset() {
    for (const id of pointers.keys()) {
      if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id);
    }
    pointers.clear();
    start = tap = null;
    zoom(1);
  }

  function point() {
    const [a, b = a] = pointers.values();
    const bounds = stage.getBoundingClientRect();
    return {
      cx: (a.x + b.x - bounds.left - bounds.right) / 2,
      cy: (a.y + b.y - bounds.top - bounds.bottom) / 2,
      gap: Math.hypot(a.x - b.x, a.y - b.y),
    };
  }

  stage.onpointerdown = (event) => {
    if (event.button !== 0 || pointers.size >= 2) return;
    if (event.isTrusted) stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    start = { ...point(), x, y, scale, time: event.timeStamp, single: pointers.size === 1 };
    if (!start.single) tap = null;
  };
  stage.onpointermove = (event) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const { cx, cy, gap } = point();
    if (Math.hypot(cx - start.cx, cy - start.cy) > 10) start.dragged = true;
    if (pointers.size === 2 && start.gap) {
      scale = clamp((start.scale * gap) / start.gap, 1, maxZoom);
    }
    x = cx + ((start.x - start.cx) * scale) / start.scale;
    y = cy + ((start.y - start.cy) * scale) / start.scale;
    paint();
  };
  stage.onpointerup = (event) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const { cx, cy } = point();
    pointers.delete(event.pointerId);
    // After a pinch the remaining finger may pan, but cannot trigger a swipe.
    if (pointers.size) {
      start = { ...point(), x, y, scale, single: false };
      return;
    }
    if (!start.single) return;
    const dx = cx - start.cx;
    const dy = cy - start.cy;
    const previous = tap;
    tap = null;
    if (scale === 1 && Math.abs(dx) > Math.max(36, Math.abs(dy) * 1.5)) {
      move(dx < 0 ? 1 : -1);
    } else if (!start.dragged && Math.hypot(dx, dy) <= 10 && event.timeStamp - start.time < 350) {
      if (
        previous &&
        event.timeStamp - previous.time < 350 &&
        Math.hypot(cx - previous.cx, cy - previous.cy) < 30
      ) {
        zoom(scale > 1 ? 1 : 2, cx, cy);
      } else {
        tap = { cx, cy, time: event.timeStamp };
      }
    }
  };
  stage.onpointercancel = stage.onlostpointercapture = (event) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.clear();
    tap = start = null;
  };
  // Re-clamp panning after rotating a phone or resizing the window.
  new ResizeObserver(paint).observe(stage);
  image.addEventListener('load', paint);
  return { reset, adjust: (step) => zoom(step ? scale + step : 1) };
}

export function setupGallery(tr) {
  const dialog = $('preview');
  const image = $('fullImage');
  const stage = document.createElement('div');
  const failure = document.createElement('span');
  const controls = document.createElement('div');
  const position = document.createElement('span');
  stage.className = 'gallery-stage';
  controls.className = 'gallery-controls';
  position.setAttribute('role', 'status');
  $('filename').setAttribute('aria-live', 'polite');
  image.draggable = false;
  image.replaceWith(stage);
  stage.append(image, failure);
  dialog.append(controls);
  let pictures = [];
  let index;
  let url;

  function button(id, text, action) {
    const el = document.createElement('button');
    el.id = id;
    el.type = 'button';
    el.textContent = text;
    el.onclick = action;
    return el;
  }
  const previous = button('previousImage', '‹', () => move(-1));
  const next = button('nextImage', '›', () => move(1));
  const minus = button('zoomOut', '−', () => view.adjust(-0.5));
  const plus = button('zoomIn', '+', () => view.adjust(0.5));
  const reset = button('resetZoom', '', () => view.reset());
  controls.append(previous, position, next, minus, reset, plus);
  const view = gestures(stage, image, move, (scale) => {
    reset.textContent = Math.round(scale * 100) + '%';
    minus.disabled = scale === 1;
    plus.disabled = scale === maxZoom;
  });

  function release() {
    view.reset();
    image.removeAttribute('src');
    if (url) URL.revokeObjectURL(url);
    url = null;
    failure.hidden = true;
  }

  function move(step) {
    if (!pictures.length || (step && pictures.length === 1)) return;
    release();
    index = (index + step + pictures.length) % pictures.length;
    const { title, file } = pictures[index];
    $('filename').textContent = title;
    position.textContent = index + 1 + ' / ' + pictures.length;
    url = URL.createObjectURL(file);
    image.src = url;
  }
  image.onerror = () => {
    if (url) failure.hidden = false;
  };
  image.onload = () => {
    failure.hidden = true;
  };

  function clear() {
    release();
    pictures = [];
    $('filename').textContent = '';
    $('previewTimer').textContent = '';
    position.textContent = '';
  }
  function close() {
    if (dialog.open) dialog.close();
    if (pictures.length) clear();
  }
  $('closePreview').onclick = close;
  dialog.onclick = (event) => {
    if (event.target === dialog) close();
  };
  dialog.onclose = () => {
    // A queued close event can arrive after a new preview was opened.
    if (!dialog.open && pictures.length) clear();
  };
  dialog.onkeydown = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'ArrowLeft') move(-1);
    else if (event.key === 'ArrowRight') move(1);
    else if (event.key === '+' || event.key === '=') view.adjust(0.5);
    else if (event.key === '-') view.adjust(-0.5);
    else if (event.key === '0') view.reset();
    else return;
    event.preventDefault();
  };

  function open(items, selected, outgoing) {
    if (dialog.open || !items.includes(selected)) return;
    pictures = items;
    index = pictures.indexOf(selected);
    for (const [el, label] of [
      [previous, tr('上一张', 'Previous image')],
      [next, tr('下一张', 'Next image')],
      [minus, tr('缩小', 'Zoom out')],
      [plus, tr('放大', 'Zoom in')],
      [reset, tr('重置缩放', 'Reset zoom')],
    ]) {
      el.title = label;
      el.setAttribute('aria-label', label);
    }
    failure.textContent = tr('无法预览此图片', 'Cannot preview this image');
    previous.hidden = position.hidden = next.hidden = pictures.length < 2;
    $('previewTimer').textContent = outgoing ? '' : $('timer').textContent;
    move(0);
    dialog.showModal();
  }
  return { open, close };
}
