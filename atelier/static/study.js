const status = document.querySelector('#feedback');
for (const trail of document.querySelectorAll('.trail')) {
  const controls = trail.querySelector('[data-trail-controls]');
  const strip = trail.querySelector('.course-strip');
  if (!controls || !strip) continue;
  const arrows = controls.querySelectorAll('[data-scroll]');
  for (const arrow of arrows) {
    arrow.hidden = false;
    arrow.addEventListener('click', () => strip.scrollBy({
      left: Number(arrow.dataset.scroll) * strip.clientWidth * 0.85,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    }));
  }
}
const searchBox = document.querySelector('#library-search');
if (searchBox && new URLSearchParams(location.search).has('buscar')) searchBox.focus();
if (document.querySelector('.top')) {
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (searchBox) searchBox.focus();
      else location.assign('/?buscar=1');
    }
  });
}
for (const zone of document.querySelectorAll('[data-drop-field]')) {
  const input = zone.querySelector('input[type=file]');
  const hint = zone.querySelector('.drop-hint');
  const defaultText = hint.textContent;
  input.addEventListener('change', () => {
    hint.textContent = Array.from(input.files).map(file => file.name).join(', ') || defaultText;
  });
  zone.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    zone.classList.add('dragging');
    event.dataTransfer.dropEffect = 'copy';
  });
  zone.addEventListener('dragleave', event => {
    if (!zone.contains(event.relatedTarget)) zone.classList.remove('dragging');
  });
  zone.addEventListener('drop', event => {
    event.preventDefault();
    zone.classList.remove('dragging');
    if (!event.dataTransfer.files.length) return;
    const selection = new DataTransfer();
    const files = Array.from(event.dataTransfer.files);
    for (const file of input.multiple ? files : files.slice(0,1)) selection.items.add(file);
    input.files = selection.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
  });
}
const sidebar = document.querySelector('#lesson-syllabus');
if (sidebar) {
  const show = document.querySelector('[data-syllabus-open]');
  const hide = document.querySelector('[data-syllabus-close]');
  hide.hidden = false;
  const toggle = visible => {
    sidebar.hidden = !visible;
    show.hidden = visible;
    show.setAttribute('aria-expanded', visible);
    sidebar.closest('.study').classList.toggle('syllabus-closed', !visible);
    (visible ? hide : show).focus();
  };
  hide.addEventListener('click', () => toggle(false));
  show.addEventListener('click', () => toggle(true));
}
for (const input of document.querySelectorAll('[data-cover]')) {
  const form = input.form;
  const image = form.querySelector('[data-cover-preview="' + input.dataset.cover + '"]');
  const focus = form.elements.focus;
  let temporary;
  const original = image.getAttribute('src');
  const frame = () => { image.style.objectPosition = focus.value; };
  frame();
  focus.addEventListener('change', frame);
  input.addEventListener('change', () => {
    if (temporary) URL.revokeObjectURL(temporary);
    temporary = input.files[0] ? URL.createObjectURL(input.files[0]) : null;
    image.hidden = !(temporary || original);
    if (!image.hidden) image.src = temporary || original;
  });
}

for (const form of document.querySelectorAll('[data-upload]')) {
  form.addEventListener('submit', event => {
    if (!form.elements.video.files.length || !event.submitter) return;
    event.preventDefault();
    const body = new FormData(form, event.submitter);
    const button = event.submitter;
    const label = document.createElement('p');
    label.setAttribute('role', 'status');
    label.textContent = 'Preparando envio…';
    form.append(label);
    const upload = new XMLHttpRequest();
    button.disabled = true;
    upload.open('POST', form.action);
    upload.upload.addEventListener('progress', progress => {
      if (progress.lengthComputable) label.textContent = 'Enviando vídeo · ' + Math.round(progress.loaded / progress.total * 100) + '%';
    });
    upload.addEventListener('load', () => {
      if (upload.status === 200 && upload.responseText.includes('role="alert"')) {
        const page = new DOMParser().parseFromString(upload.responseText, 'text/html');
        label.textContent = page.querySelector('[role="alert"]')?.textContent || 'Falha no envio.';
        button.disabled = false;
      } else if (upload.status === 200 && upload.responseURL) {
        location.assign(upload.responseURL);
      } else {
        label.textContent = 'Falha no envio · HTTP ' + upload.status;
        button.disabled = false;
      }
    });
    upload.addEventListener('error', () => {
      label.textContent = 'Envio interrompido. Tente novamente.';
      button.disabled = false;
    });
    upload.send(body);
  });
}
for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const field = document.getElementById(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(field.value ?? field.textContent);
      status.textContent = 'Copiado.';
    } catch {
      status.textContent = 'Selecione o texto e copie pelo navegador.';
    }
  });
}

const video = document.querySelector('video[data-position]');
const filter = document.querySelector('#find-transcript');
if (filter) {
  const raw = document.querySelector('#transcript');
  const output = document.querySelector('#transcript-results');
  const timed = /\d{2}:\d{2}[.,]\d+\s*-->/.test(raw.textContent);
  const blocks = raw.textContent.split(timed ? /\r?\n\s*\r?\n/ : /\r?\n/);
  filter.addEventListener('input', () => {
    const term = filter.value.trim().toLocaleLowerCase();
    raw.hidden = Boolean(term);
    output.replaceChildren();
    if (!term) return;
    for (const block of blocks) {
      if (!block.toLocaleLowerCase().includes(term)) continue;
      const entry = document.createElement('p');
      entry.textContent = block.replace(/\r?\n/g, ' ');
      const match = block.match(/(?:(\d+):)?(\d{2}):(\d{2})[.,](\d+)\s*-->/);
      if (video && match) {
        const [, hours = '0', minutes, seconds, fraction] = match;
        const jump = document.createElement('button');
        jump.textContent = 'Ir ao trecho';
        jump.addEventListener('click', () => {
          video.currentTime = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) + Number('0.' + fraction);
          video.scrollIntoView({block: 'center'});
        });
        entry.append(' ', jump);
      }
      output.append(entry);
    }
    if (!output.childElementCount) output.textContent = 'Nenhum trecho encontrado.';
  });
}
if (video) {
  const tools = document.querySelector('[data-player-tools]');
  tools.hidden = false;
  for (const button of tools.querySelectorAll('[data-seek]')) {
    button.addEventListener('click', () => {
      if (Number.isFinite(video.duration)) {
        video.currentTime = Math.min(video.duration, Math.max(0, video.currentTime + Number(button.dataset.seek)));
      }
    });
  }
  tools.querySelector('[data-rate]').addEventListener('change', event => {
    video.playbackRate = Number(event.target.value);
  });
  const token = video.dataset.csrf;
  let saved = Number(video.dataset.position);
  video.addEventListener('loadedmetadata', () => {
    const requested = new URLSearchParams(location.search).get('t');
    const position = requested === null ? saved : Number(requested);
    if (position >= 0 && position < video.duration) video.currentTime = position;
  }, { once: true });
  const savePosition = () => {
    if (!Number.isFinite(video.currentTime) || video.readyState < 1) return;
    if (Math.abs(video.currentTime - saved) < 0.25) return;
    saved = video.currentTime;
    navigator.sendBeacon(video.dataset.study,
      new URLSearchParams({csrf: token, action: 'position', position: String(saved)}));
  };
  setInterval(() => { if (!video.paused) savePosition(); }, 5000);
  video.addEventListener('pause', savePosition);
  window.addEventListener('pagehide', savePosition);
}
