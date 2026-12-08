(function () {
  'use strict';
  const C = window.CASO;
  const app = document.getElementById('app');
  const STORE = 'caso001-v1';

  const META = {
    s0: { num: '00', title: 'Início', desc: 'Vídeo, podcast e o relatório inicial. Comecem por aqui, todos juntos.' },
    s1: { num: '01', title: 'Os suspeitos', desc: 'Fichas, histórias e os depoimentos em áudio dos cinco suspeitos.' },
    s2: { num: '02', title: 'As evidências', desc: 'Câmeras, registros, laudos, documentos e o diário de Otávio.' },
    s3: { num: '03', title: 'O cofre da biblioteca', desc: 'Abre com uma única palavra, escolhida por Otávio.' },
    s4: { num: '04', title: 'A solução', desc: 'Só depois de decidirem quem matou, como e por quê.' },
  };
  const RANKS = ['Detetive Mestre', 'Detetive Experiente', 'Caso resolvido, mas com tropeços'];

  // ---------- storage (best effort)
  function load() { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; } }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) {} }
  let state = load();
  state.pw = state.pw || {};
  state.accused = state.accused || [];
  if (!state.dicas || typeof state.dicas !== 'object') state.dicas = {};

  // ---------- crypto
  const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
  const b64 = s => Uint8Array.from(atob(s.trim()), c => c.charCodeAt(0));
  const getEnc = async name => { const r = await fetch('data/' + name); if (!r.ok) throw new Error('rede'); return b64(await r.text()); };
  const keys = {}, manifests = {}, urls = {};

  async function deriveKey(pw, salt) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(norm(pw)), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: C.iter, hash: 'SHA-256' }, base,
      { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  }
  async function decrypt(key, buf) {
    const b = new Uint8Array(buf);
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12));
  }
  async function tryUnlock(stage, pw) {
    const kek = await deriveKey(pw, b64(stage.salt));
    let raw = null;
    for (const w of stage.wraps) {
      try { raw = await decrypt(kek, b64(w)); break; } catch (e) { /* not this one */ }
    }
    if (!raw) throw new Error('senha');
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const plain = await decrypt(key, await getEnc(stage.id + '-manifest.txt'));
    keys[stage.id] = key;
    manifests[stage.id] = JSON.parse(new TextDecoder().decode(plain));
    return true;
  }
  async function blobFor(stageId, name, mime) {
    if (!keys[stageId]) return name.includes('/') ? name : 'data/' + name;
    if (urls[name]) return urls[name];
    const plain = await decrypt(keys[stageId], await getEnc(name));
    urls[name] = URL.createObjectURL(new Blob([plain], { type: mime }));
    return urls[name];
  }

  const stageById = id => C.stages.find(s => s.id === id);
  const isOpen = id => { const s = stageById(id); return s.open || !!manifests[s.id]; };
  const manifestOf = id => { const s = stageById(id); return s.open ? s.manifest : manifests[id]; };

  // restore saved passwords
  async function restore() {
    for (const s of C.stages) {
      if (s.open || !state.pw[s.id]) continue;
      try { await tryUnlock(s, state.pw[s.id]); } catch (e) { delete state.pw[s.id]; }
    }
    save();
  }

  // ---------- helpers
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
    return e;
  }
  function confirmBox(text, yesLabel) {
    return new Promise(resolve => {
      const m = document.getElementById('modal');
      document.getElementById('modalText').textContent = text;
      const yes = document.getElementById('modalYes'), no = document.getElementById('modalNo');
      yes.textContent = yesLabel || 'Confirmar';
      m.hidden = false;
      const done = v => { m.hidden = true; yes.onclick = no.onclick = null; resolve(v); };
      yes.onclick = () => done(true); no.onclick = () => done(false);
    });
  }
  async function openViewer(title, stageId, pages) {
    const v = document.getElementById('viewer'), body = document.getElementById('viewerBody');
    document.getElementById('viewerTitle').textContent = title;
    body.replaceChildren(el('p', { class: 'loading' }, 'Abrindo…'));
    v.hidden = false; document.body.style.overflow = 'hidden';
    const imgs = [];
    for (const p of pages) imgs.push(el('img', { src: await blobFor(stageId, p, 'image/jpeg'), alt: title }));
    body.replaceChildren(...imgs); body.scrollTop = 0;
  }
  document.getElementById('viewerClose').onclick = () => { document.getElementById('viewer').hidden = true; document.body.style.overflow = ''; };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') document.getElementById('viewerClose').click(); });

  // ---------- home
  function renderHome() {
    location.hash = '';
    const stages = C.stages.map(s => {
      const m = META[s.id], open = isOpen(s.id);
      const card = el('section', { class: 'stage ' + (open ? 'open' : 'locked') },
        el('div', { class: 'stage-head' },
          el('div', {}, el('div', { class: 'stage-num' }, 'Etapa ' + m.num), el('h3', {}, m.title)),
          el('span', { class: 'badge ' + (open ? 'ok' : 'lock') }, open ? 'Aberta' : 'Trancada')),
        el('p', {}, m.desc));
      if (open) {
        card.append(el('div', {}, el('button', { class: 'btn', type: 'button', onclick: () => go(s.id) }, s.id === 's4' ? 'Ir para a acusação' : 'Abrir')));
      } else {
        const input = el('input', { type: 'text', inputmode: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'Senha', 'aria-label': 'Senha da etapa ' + m.num });
        const err = el('div', { class: 'err' });
        const btn = el('button', { class: 'btn', type: 'submit' }, 'Destrancar');
        const form = el('form', { class: 'unlock', onsubmit: async e => {
          e.preventDefault();
          if (!input.value.trim()) return;
          btn.disabled = true; err.textContent = 'Conferindo…'; err.classList.remove('shake');
          try {
            await tryUnlock(s, input.value);
            state.pw[s.id] = norm(input.value); save();
            go(s.id);
          } catch (x) {
            err.textContent = x.message === 'rede' || x.name === 'TypeError' ? 'Não consegui carregar a etapa. Confiram a internet.' : 'Senha errada.';
            void err.offsetWidth; err.classList.add('shake'); btn.disabled = false;
          }
        } }, input, btn);
        card.append(form, err);
      }
      const idx = C.stages.indexOf(s);
      if (!open && idx > 0 && isOpen(C.stages[idx - 1].id)) {
        const prev = manifestOf(C.stages[idx - 1].id);
        if (prev && prev.dicasNext) card.append(renderDicas(s.id, prev.dicasNext));
      }
      return card;
    });
    app.replaceChildren(
      el('div', { class: 'hero' },
        el('div', { class: 'kicker' }, 'Confidencial'),
        el('h1', {}, 'Um empresário morto na biblioteca. Cinco suspeitos.'),
        el('p', { class: 'lead' }, 'Joguem em grupo e na ordem. Cada etapa traz novas provas; as senhas estão nas etapas anteriores. Toda mentira deste caso pode ser desmentida por uma evidência.')),
      el('div', { class: 'stages' }, stages));
    window.scrollTo(0, 0);
  }

  function renderDicas(sid, dicas) {
    const list = el('div', { class: 'dica-list' });
    const labels = ['Ver a Dica 1', 'Ver a Dica 2', 'Ver a resposta'];
    const seen = () => state.dicas[sid] || 0;
    function draw() {
      list.replaceChildren();
      for (let i = 0; i < seen(); i++) list.append(el('div', { class: 'dica' }, dicas[i]));
      if (seen() < dicas.length) {
        const n = seen();
        list.append(el('div', {}, el('button', { class: 'btn ghost', type: 'button', onclick: async () => {
          const ok = await confirmBox(n === 2 ? 'Mostrar a resposta? Depois dela não tem volta.' : 'Mostrar a ' + labels[n].slice(4) + '? Tentem mais um pouco antes, se puderem.', 'Mostrar');
          if (ok) { state.dicas[sid] = n + 1; save(); draw(); }
        } }, labels[n])));
      }
    }
    draw();
    return el('details', { class: 'dicas', open: seen() ? '' : null }, el('summary', {}, 'Travaram? Dicas desta senha'), list);
  }

  // ---------- stage view
  function go(id) { location.hash = id; }
  window.addEventListener('hashchange', route);

  async function itemCard(stageId, it) {
    if (it.t === 'doc') {
      const thumb = el('button', { class: 'thumb', type: 'button', 'aria-label': 'Abrir ' + it.title, onclick: () => openViewer(it.title, stageId, it.pages) },
        it.pages.length > 1 ? el('span', { class: 'pages' }, it.pages.length + ' pág.') : null);
      blobFor(stageId, it.pages[0], 'image/jpeg').then(u => { thumb.style.backgroundImage = 'url("' + u + '")'; });
      return el('div', { class: 'card' }, thumb, el('div', { class: 'card-body' }, el('div', { class: 'card-title' }, it.title)));
    }
    if (it.t === 'img') {
      const thumb = el('button', { class: 'thumb photo', type: 'button', 'aria-label': 'Ampliar ' + it.title, onclick: () => openViewer(it.title, stageId, [it.src]) });
      blobFor(stageId, it.src, 'image/jpeg').then(u => { thumb.style.backgroundImage = 'url("' + u + '")'; });
      const body = el('div', { class: 'card-body' }, el('div', { class: 'card-title' }, it.title), it.caption ? el('div', { class: 'caption' }, it.caption) : null);
      if (it.reveal) {
        const box = el('div', {});
        box.append(el('button', { class: 'btn ghost', type: 'button', onclick: () => box.replaceChildren(el('div', { class: 'reveal-box' }, it.reveal.body)) }, it.reveal.label));
        body.append(box);
      }
      return el('div', { class: 'card' + (it.caption ? ' wide' : '') }, thumb, body);
    }
    if (it.t === 'audio' || it.t === 'video') {
      const media = el(it.t, { controls: '', preload: 'none', playsinline: '' });
      const body = el('div', { class: 'card-body' }, el('div', { class: 'card-title' }, it.title), media,
        it.caption ? el('div', { class: 'caption' }, it.caption) : null,
        it.transcript ? el('details', { class: 'transcript' }, el('summary', {}, 'Ler a transcrição'), el('div', {}, it.transcript)) : null);
      blobFor(stageId, it.src, it.t === 'audio' ? 'audio/mpeg' : 'video/mp4').then(u => { media.src = u; });
      return el('div', { class: 'card wide' }, body);
    }
    if (it.t === 'text') {
      return el('div', { class: 'card wide' }, el('div', { class: 'card-body' }, el('div', { class: 'card-title' }, it.title), el('div', { class: 'textdoc' }, it.body)));
    }
  }

  async function renderStage(id) {
    const m = META[id], man = manifestOf(id);
    const parts = [
      el('button', { class: 'btn ghost back', type: 'button', onclick: renderHome }, '← Todas as etapas'),
      el('div', { class: 'kicker' }, 'Etapa ' + m.num), el('h1', {}, m.title)];
    for (const sec of man.sections) {
      const grid = el('div', { class: 'grid' });
      for (const it of sec.items) grid.append(await itemCard(id, it));
      parts.push(el('section', { class: 'section' }, el('h2', {}, sec.title), sec.note ? el('p', { class: 'section-note' }, sec.note) : null, grid));
    }
    if (id === 's4') parts.push(...renderAccuse(man));
    if (man.next) parts.push(el('div', { class: 'next' }, el('div', { class: 'kicker' }, 'Próximo passo'), el('pre', {}, man.next),
      el('div', { style: 'margin-top:12px' }, el('button', { class: 'btn', type: 'button', onclick: renderHome }, 'Voltar às etapas'))));
    app.replaceChildren(...parts);
    window.scrollTo(0, 0);
  }

  function renderAccuse(man) {
    const out = [];
    out.push(el('section', { class: 'section' }, el('h2', {}, 'Como funciona'), el('div', { class: 'rules' }, man.rules)));
    const grid = el('div', { class: 'accuse-grid' });
    const tally = el('p', { class: 'tally' });
    const result = el('div', {});
    function draw() {
      grid.replaceChildren();
      for (const [key, s] of Object.entries(man.solutions)) {
        const done = state.accused.includes(key);
        grid.append(el('button', { class: 'suspect' + (done ? ' done' : ''), type: 'button', onclick: () => accuse(key) },
          el('strong', {}, s.name), el('span', { class: 'role' }, s.role)));
      }
      const n = state.accused.length;
      tally.textContent = n ? 'Acusações feitas: ' + n + ' (' + state.accused.map(k => man.solutions[k].name.split(' ')[0]).join(', ') + ')' : 'Nenhuma acusação ainda.';
    }
    async function accuse(key) {
      const s = man.solutions[key];
      const already = state.accused.includes(key);
      if (!already) {
        const ok = await confirmBox('Acusar ' + s.name + '?\n\nIsso conta como uma acusação. Preencham a folha de acusação antes.', 'Acusar');
        if (!ok) return;
        if (!state.accused.includes(man.culprit)) state.accused.push(key);
        save();
      }
      draw();
      const won = key === man.culprit;
      const pos = state.accused.indexOf(man.culprit);
      result.replaceChildren(el('div', { class: 'verdict ' + (won ? 'win' : 'lose') },
        el('div', { class: 'kicker' }, won ? 'Caso encerrado' : 'Acusação errada'),
        el('h3', {}, won ? RANKS[Math.min(pos, 2)] : s.name + ' é inocente.'),
        el('p', { class: 'caption' }, won ? 'Vocês acertaram na ' + (pos + 1) + 'ª acusação.' : 'O jogo continua. Voltem às provas, discutam e acusem de novo.'),
        el('div', { style: 'margin-top:12px' }, el('button', { class: 'btn', type: 'button', onclick: () => openViewer('Solução — ' + s.name, 's4', s.pages) }, won ? 'Ler a solução completa' : 'Ler por que ' + s.name.split(' ')[0] + ' é inocente'))));
      result.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    draw();
    out.push(el('section', { class: 'section' }, el('h2', {}, 'Quem matou Otávio Ribeiro?'),
      el('p', { class: 'section-note' }, 'Toquem no suspeito que vocês acusam.'), grid, tally, result));
    return out;
  }

  // ---------- reset
  document.getElementById('resetBtn').onclick = async () => {
    if (await confirmBox('Recomeçar o caso neste aparelho? Todas as etapas voltam a ficar trancadas e as acusações são apagadas.', 'Recomeçar')) {
      state = { pw: {}, accused: [], dicas: {} }; save();
      for (const k of Object.keys(keys)) delete keys[k];
      for (const k of Object.keys(manifests)) delete manifests[k];
      renderHome();
    }
  };
  document.getElementById('homeBtn').onclick = renderHome;

  function route() {
    const id = location.hash.slice(1);
    if (id && META[id] && isOpen(id)) renderStage(id); else renderHome();
  }

  if (!window.crypto || !crypto.subtle) {
    app.replaceChildren(el('p', {}, 'Este navegador não consegue abrir o caso. Abram o site pelo endereço https:// num navegador atualizado.'));
    return;
  }
  app.replaceChildren(el('p', { class: 'loading' }, 'Abrindo o arquivo do caso…'));
  restore().then(route);
})();
