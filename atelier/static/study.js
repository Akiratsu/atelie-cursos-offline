const status = document.querySelector('#feedback');
for (const trail of document.querySelectorAll('.trail')) {
  const controls = trail.querySelector('[data-trail-controls]');
  const strip = trail.querySelector('.course-strip');
  const expand = controls.querySelector('[data-expand]');
  const arrows = controls.querySelectorAll('[data-scroll]');
  controls.hidden = false;
  for (const arrow of arrows) {
    arrow.addEventListener('click', () => strip.scrollBy({
      left: Number(arrow.dataset.scroll) * strip.clientWidth * 0.85,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    }));
  }
  expand.addEventListener('click', () => {
    const expanded = strip.classList.toggle('expanded');
    expand.setAttribute('aria-expanded', expanded);
    expand.textContent = expanded ? 'Mostrar carrossel' : 'Ver todos';
    for (const arrow of arrows) arrow.hidden = expanded;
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
