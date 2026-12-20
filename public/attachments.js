import { MAX_FILES, MAX_FILE_BYTES } from './crypto.js';

const $ = (id) => document.getElementById(id);
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/bmp']);
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '/icons.svg#' + name);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}

function size(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KiB';
  return (bytes / 1048576).toFixed(2) + ' MiB';
}

export function setupAttachments(tr) {
  const editor = $('editor');
  const preview = $('preview');
  const draft = [];
  let received = [];
  const urls = new Set();
  const total = () => draft.reduce((sum, file) => sum + file.size, 0);
  const objectUrl = (file) => {
    const url = URL.createObjectURL(file);
    urls.add(url);
    return url;
  };

  function release() {
    if (preview.open) preview.close();
    $('fullImage').removeAttribute('src');
    $('filename').textContent = '';
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
    $('draftFiles').replaceChildren();
    $('receivedFiles').replaceChildren();
  }

  function card(file, index, outgoing) {
    const row = document.createElement('div');
    row.className = 'file-row';
    const title = file.name.replace(/[\u202a-\u202e\u2066-\u2069]/gi, '');
    const header = document.createElement('div');
    header.className = 'file-label';
    const name = document.createElement('bdi');
    const detail = document.createElement('small');
    name.title = name.textContent = title;
    detail.textContent = size(file.size);
    header.append(name, detail);
    const picture = imageTypes.has(file.type);
    const info = document.createElement(picture ? 'button' : 'div');
    info.className = 'file-info';
    info.append(icon('file'), header);
    if (picture) {
      info.type = 'button';
      const src = objectUrl(file);
      const img = document.createElement('img');
      img.alt = '';
      img.src = src;
      img.onerror = () => {
        img.replaceWith(icon('file'));
        info.disabled = true;
      };
      info.firstChild.replaceWith(img);
      info.setAttribute('aria-label', tr('预览 ', 'Preview ') + title);
      info.onclick = () => {
        $('filename').textContent = title;
        $('fullImage').src = src;
        $('previewTimer').textContent = outgoing ? '' : $('timer').textContent;
        preview.showModal();
      };
    }
    row.append(info);
    if (outgoing) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.setAttribute('aria-label', tr('移除 ', 'Remove ') + title);
      remove.onclick = () => {
        draft.splice(index, 1);
        $('status').textContent = '';
        render();
      };
      remove.append(icon('close'));
      row.append(remove);
    } else {
      // Untrusted files are only exposed as downloads. Never mount HTML,
      // SVG, PDF or script content in a frame on the application's origin.
      const download = document.createElement('a');
      download.download = title || 'attachment';
      download.href = objectUrl(file.slice(0, file.size, 'application/octet-stream'));
      download.setAttribute('aria-label', tr('下载 ', 'Download ') + title);
      download.append(icon('download'));
      row.append(download);
    }
    return row;
  }

  function render() {
    release();
    $('capacity').textContent = draft.length ? size(total()) + ' / 5 MiB' : '≤ 5 MiB';
    $('draftFiles').append(...draft.map((f, i) => card(f, i, true)));
    $('receivedFiles').append(...received.map((f, i) => card(f, i, false)));
  }

  function add(files) {
    if (files.length === 0 || $('generate').disabled || $('compose').hidden) return;
    let error = '';
    if (files.length + draft.length > MAX_FILES) {
      error = tr('每封密信最多添加 8 个附件。', 'Up to 8 attachments per note.');
    } else if (files.reduce((n, file) => n + file.size, total()) > MAX_FILE_BYTES) {
      error = tr(
        '附件合计不能超过 5 MiB。请移除文件或压缩后重试。',
        'Attachments exceed 5 MiB. Remove or compress files first.',
      );
    }
    $('status').textContent = error;
    if (error) return;
    draft.push(...files);
    $('message').setCustomValidity('');
    render();
    $('draftFiles').scrollTop = $('draftFiles').scrollHeight;
  }

  for (const [button, picker] of [
    ['addImage', 'images'],
    ['addFile', 'files'],
  ]) {
    $(button).onclick = () => $(picker).click();
    $(picker).onchange = () => {
      add([...$(picker).files]);
      $(picker).value = '';
    };
  }
  $('closePreview').onclick = () => preview.close();
  preview.onclick = (event) => {
    if (event.target === preview) preview.close();
  };
  preview.onclose = () => {
    $('fullImage').removeAttribute('src');
    $('filename').textContent = '';
  };
  document.addEventListener('paste', (event) => {
    if ($('compose').hidden || $('guide').open || $('customDialog').open || preview.open) return;
    const files = [...event.clipboardData.files];
    if (files.length) {
      event.preventDefault();
      add(files);
    }
  });
  window.addEventListener('dragover', (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    editor.classList.toggle('drag', editor.contains(event.target));
  });
  window.addEventListener('dragleave', (event) => {
    if (!editor.contains(event.relatedTarget)) editor.classList.remove('drag');
  });
  window.addEventListener('drop', (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    editor.classList.remove('drag');
    if ($('compose').contains(event.target)) add([...event.dataTransfer.files]);
  });
  return {
    draft,
    render,
    receive(files) {
      received = files;
      render();
    },
    clear() {
      release();
      draft.length = 0;
      received = [];
      $('previewTimer').textContent = '';
      $('images').value = $('files').value = '';
    },
  };
}
