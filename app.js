(function () {
  'use strict';
  const C = window.CASO;
  const app = document.getElementById('app');
  const STORE = 'caso001-v1';

  const META = {
    s0: { num: '00', title: 'Início', desc: 'Vídeo, podcast, o relatório inicial e a planta da casa. Comecem por aqui, todos juntos.' },
    s1: { num: '01', title: 'Os suspeitos', desc: 'Fichas, histórias e os depoimentos em áudio dos cinco suspeitos.' },
    s2: { num: '02', title: 'As evidências', desc: 'Câmeras, registros, laudos, documentos e o diário de Otávio.' },
    s3: { num: '03', title: 'O cofre da biblioteca', desc: 'Abre com uma única palavra, escolhida por Otávio.' },
    s4: { num: '04', title: 'A solução', desc: 'Só depois de decidirem quem matou, como e por quê.' },
  };
  const RANKS = ['Detetive Mestre', 'Detetive Experiente', 'Caso resolvido, mas com tropeços'];
  const SUSPECTS = [['marina', 'Marina Ribeiro'], ['rafael', 'Rafael Ribeiro'], ['clara', 'Clara Nogueira'], ['tomas', 'Tomás Almeida'], ['julia', 'Júlia Prado']];

  // ---------- storage (best effort)
  function load() { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; } }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) {} }
  let state = load();
  state.pw = state.pw || {};
  state.accused = state.accused || [];
  if (!state.dicas || typeof state.dicas !== 'object') state.dicas = {};
  state.notes = state.notes || { quadro: {}, text: '' };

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
  async function decrypt(key, b) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12)); }
  async function tryUnlock(stage, pw) {
    const kek = await deriveKey(pw, b64(stage.salt));
    let raw = null;
    for (const w of stage.wraps) { try { raw = await decrypt(kek, b64(w)); break; } catch (e) { /* next */ } }
    if (!raw) throw new Error('senha');
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const plain = await decrypt(key, await getEnc(stage.id + '-manifest.txt'));
    keys[stage.id] = key;
    manifests[stage.id] = JSON.parse(new TextDecoder().decode(plain));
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
      else if (k === 'html') e.innerHTML = v;            // only for the case's own authored text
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
      m.hidden = false; yes.focus();
      const done = v => { m.hidden = true; yes.onclick = no.onclick = null; resolve(v); };
      yes.onclick = () => done(true); no.onclick = () => done(false);
    });
  }
  const viewer = document.getElementById('viewer'), viewerBody = document.getElementById('viewerBody');
  function openViewerWith(title, nodes) {
    document.getElementById('viewerTitle').textContent = title;
    viewerBody.replaceChildren(...nodes);
    viewer.hidden = false; document.body.style.overflow = ''; document.documentElement.style.overflow = 'hidden';
    viewerBody.scrollTop = 0;
  }
  function closeViewer() { viewer.hidden = true; document.documentElement.style.overflow = ''; }
  document.getElementById('viewerClose').onclick = closeViewer;
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeViewer(); closeNotes(); } });

  async function openImage(title, stageId, src) {
    openViewerWith(title, [el('p', { class: 'loading' }, 'Abrindo…')]);
    viewerBody.replaceChildren(el('img', { src: await blobFor(stageId, src, 'image/jpeg'), alt: title }));
  }
  async function openPage(stageId, page) {
    openViewerWith(page.title, [el('p', { class: 'loading' }, 'Abrindo…')]);
    viewerBody.replaceChildren(await renderPaper(stageId, page.blocks));
  }

  // ---------- paper documents
  async function renderPaper(stageId, blocks) {
    const inner = el('div', { class: 'paper-in' });
    for (const b of blocks) {
      const k = b[0];
      if (k === 'cover') inner.append(el('h1', { class: 'cover', html: b[1] }));
      else if (k === 'h1' || k === 'h2' || k === 'h3') inner.append(el(k, { html: b[1] }));
      else if (k === 'p') inner.append(el('p', { html: b[1] }));
      else if (k === 'lead' || k === 'big' || k === 'small') inner.append(el('p', { class: k, html: b[1] }));
      else if (k === 'quote') inner.append(el('blockquote', { html: b[1] }));
      else if (k === 'rule') inner.append(el('hr'));
      else if (k === 'table') {
        const t = el('table', {}, el('thead', {}, el('tr', {}, b[1].map(h => el('th', { html: h })))),
          el('tbody', {}, b[2].map(r => el('tr', {}, r.map(c => el('td', { html: String(c) }))))));
        const long = b[2].some(r => String(r[0]).length > 14);
        inner.append(el('div', { class: 'ptable' + (long ? ' wrapfirst' : '') }, t));
      } else if (k === 'img') {
        inner.append(el('figure', {}, el('img', { src: await blobFor(stageId, b[1], 'image/jpeg'), alt: b[2] || '' }), b[2] ? el('figcaption', {}, b[2]) : null));
      } else if (k === 'map') inner.append(renderMap(b[1], b[2]));
    }
    return el('article', { class: 'paper' }, el('div', { class: 'paper-band' }, el('span', {}, 'CASO 001 — VALE ALTO'), el('span', {}, 'CONFIDENCIAL')), inner);
  }

  function renderMap(variant, svg) {
    const wrap = el('div', { class: 'plan', html: svg });
    if (variant !== 'plan') return wrap;
    const info = el('div', { class: 'room-info' }, 'Toquem num cômodo para ver os detalhes.');
    const pick = g => {
      wrap.querySelectorAll('.room.on').forEach(x => x.classList.remove('on'));
      g.classList.add('on');
      const r = C.rooms[g.dataset.room];
      info.replaceChildren(el('strong', {}, r[0] + ': '), r[1]);
    };
    wrap.querySelectorAll('.room').forEach(g => {
      g.addEventListener('click', () => pick(g));
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(g); } });
    });
    return el('div', {}, wrap, info);
  }

  // ---------- notebook
  const notes = document.getElementById('notes');
  function closeNotes() { notes.hidden = true; }
  function openNotes() {
    const q = document.getElementById('quadro');
    q.replaceChildren(...SUSPECTS.map(([k, name]) => {
      const d = state.notes.quadro[k] || (state.notes.quadro[k] = { onde: '', prova: '', out: false });
      const row = el('div', { class: 'qrow' + (d.out ? ' out' : '') });
      const chk = el('input', { type: 'checkbox', id: 'q-' + k });
      chk.checked = !!d.out;
      chk.onchange = () => { d.out = chk.checked; row.classList.toggle('out', d.out); save(); };
      const f = (field, ph) => { const i = el('input', { type: 'text', placeholder: ph, 'aria-label': name + ': ' + ph }); i.value = d[field]; i.oninput = () => { d[field] = i.value; save(); }; return i; };
      row.append(el('div', { class: 'qhead' }, el('span', {}, name), el('label', { for: 'q-' + k }, chk, 'Eliminado')),
        f('onde', 'Onde estava entre 21h05 e 21h25?'), f('prova', 'Qual prova mostra isso?'));
      return row;
    }));
    const t = document.getElementById('notesText');
    t.value = state.notes.text || '';
    t.oninput = () => { state.notes.text = t.value; save(); };
    notes.hidden = false;
  }
  document.getElementById('notesBtn').onclick = () => notes.hidden ? openNotes() : closeNotes();
  document.getElementById('notesClose').onclick = closeNotes;

  // ---------- rain
  const rainBtn = document.getElementById('rainBtn'), rainAudio = document.getElementById('rainAudio');
  rainAudio.volume = 0.35;
  rainBtn.onclick = async () => {
    const on = rainBtn.getAttribute('aria-pressed') !== 'true';
    rainBtn.setAttribute('aria-pressed', String(on));
    document.body.classList.toggle('raining', on);
    if (on) { try { await rainAudio.play(); } catch (e) { /* blocked: visual rain only */ } } else rainAudio.pause();
  };
  function lockSound() { const a = document.getElementById('lockAudio'); try { a.currentTime = 0; a.volume = 0.8; const p = a.play(); if (p) p.catch(() => {}); } catch (e) {} }
  function vaultAnimation() {
    return new Promise(res => {
      const v = document.getElementById('vault');
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return res();
      v.hidden = false;
      setTimeout(() => { v.hidden = true; res(); }, 2300);
    });
  }

  // ---------- home
  function renderHome(justOpened) {
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    const stages = C.stages.map(s => {
      const m = META[s.id], open = isOpen(s.id);
      const card = el('section', { class: 'stage ' + (open ? 'open' : 'locked') + (justOpened === s.id ? ' just-opened' : '') },
        el('div', { class: 'stage-head' },
          el('div', {}, el('div', { class: 'stage-num' }, 'Etapa ' + m.num), el('h3', {}, m.title)),
          open ? el('span', { class: 'badge ok' }, 'Aberta') : null),
        el('p', {}, m.desc));
      if (open) {
        card.append(el('div', {}, el('button', { class: 'btn', type: 'button', onclick: () => go(s.id) }, s.id === 's4' ? 'Ir para a acusação' : 'Abrir')));
      } else {
        const input = el('input', { type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'Senha', 'aria-label': 'Senha da etapa ' + m.num });
        const err = el('div', { class: 'err' });
        const btn = el('button', { class: 'btn', type: 'submit' }, 'Destrancar');
        const form = el('form', { class: 'unlock', onsubmit: async e => {
          e.preventDefault();
          if (!input.value.trim()) return;
          btn.disabled = true; err.textContent = 'Conferindo…'; err.classList.remove('shake');
          try {
            await tryUnlock(s, input.value);
            state.pw[s.id] = norm(input.value); save();
            lockSound();
            if (s.id === 's3') await vaultAnimation();
            go(s.id);
          } catch (x) {
            err.textContent = (x.message === 'rede' || x.name === 'TypeError') ? 'Não consegui carregar a etapa. Confiram a internet.' : 'Senha errada.';
            void err.offsetWidth; err.classList.add('shake'); btn.disabled = false;
          }
        } }, input, btn);
        card.append(form, err);
        const idx = C.stages.indexOf(s);
        if (idx > 0 && isOpen(C.stages[idx - 1].id)) {
          const prev = manifestOf(C.stages[idx - 1].id);
          if (prev && prev.dicasNext) card.append(renderDicas(s.id, prev.dicasNext));
        }
      }
      return card;
    });
    app.replaceChildren(
      el('div', { class: 'hero' },
        el('div', { class: 'kicker' }, 'Confidencial'),
        el('h1', {}, 'Um empresário morto na biblioteca. Cinco suspeitos.'),
        el('p', { class: 'lead' }, 'Joguem em grupo e na ordem. Cada etapa traz novas provas; as senhas são enigmas que se resolvem com elas. Usem o Caderno para anotar o que conseguirem provar.')),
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
    if (it.t === 'page') {
      const sheet = el('button', { class: 'sheet' + (it.thumb ? ' photo' : ''), type: 'button', 'aria-label': 'Abrir ' + it.title, onclick: () => openPage(stageId, it) },
        it.thumb ? null : [el('b', {}, it.title), el('span', {}, it.excerpt)]);
      if (it.thumb) blobFor(stageId, it.thumb, 'image/jpeg').then(u => { sheet.style.backgroundImage = 'url("' + u + '")'; });
      return el('div', { class: 'card' }, sheet, el('div', { class: 'card-body' }, el('div', { class: 'card-title' }, it.title)));
    }
    if (it.t === 'img') {
      const thumb = el('button', { class: 'thumb', type: 'button', 'aria-label': 'Ampliar ' + it.title, onclick: () => openImage(it.title, stageId, it.src) });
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
    if (it.t === 'link') {
      return el('div', { class: 'card wide' }, el('div', { class: 'card-body' }, el('div', { class: 'card-title' }, it.title),
        el('div', { class: 'caption' }, it.caption), el('div', {}, el('a', { class: 'btn ghost', href: it.href, target: '_blank', rel: 'noopener' }, 'Abrir o PDF'))));
    }
    if (it.t === 'text') {
      return el('div', { class: 'card wide' }, el('div', { class: 'card-body' }, el('div', { class: 'card-title' }, it.title), el('div', { class: 'textdoc' }, it.body)));
    }
  }

  async function renderStage(id) {
    const m = META[id], man = manifestOf(id);
    const parts = [
      el('button', { class: 'btn ghost back', type: 'button', onclick: () => renderHome() }, '← Todas as etapas'),
      el('div', { class: 'kicker' }, 'Etapa ' + m.num), el('h1', {}, m.title)];
    for (const sec of man.sections) {
      const grid = el('div', { class: 'grid' });
      for (const it of sec.items) grid.append(await itemCard(id, it));
      parts.push(el('section', { class: 'section' }, el('h2', {}, sec.title), sec.note ? el('p', { class: 'section-note' }, sec.note) : null, grid));
    }
    if (id === 's4') parts.push(...renderAccuse(man));
    if (man.next) {
      const nextId = C.stages[C.stages.findIndex(s => s.id === id) + 1]?.id;
      parts.push(el('div', { class: 'next' }, el('div', { class: 'kicker' }, 'Próximo passo'), el('pre', {}, man.next),
        el('div', { style: 'margin-top:12px' }, el('button', { class: 'btn', type: 'button', onclick: () => renderHome(nextId) }, 'Ir para a próxima senha'))));
    }
    app.replaceChildren(...parts);
    window.scrollTo(0, 0);
  }

  function renderAccuse(man) {
    const grid = el('div', { class: 'accuse-grid' });
    const tally = el('p', { class: 'tally' });
    const result = el('div', {});
    function draw() {
      grid.replaceChildren();
      for (const [key, s] of Object.entries(man.solutions)) {
        grid.append(el('button', { class: 'suspect' + (state.accused.includes(key) ? ' done' : ''), type: 'button', onclick: () => accuse(key) },
          el('strong', {}, s.name), el('span', { class: 'role' }, s.role)));
      }
      const n = state.accused.length;
      tally.textContent = n ? 'Acusações feitas: ' + n + ' (' + state.accused.map(k => man.solutions[k].name.split(' ')[0]).join(', ') + ')' : 'Nenhuma acusação ainda.';
    }
    async function accuse(key) {
      const s = man.solutions[key];
      if (!state.accused.includes(key)) {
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
        el('div', { style: 'margin-top:12px' }, el('button', { class: 'btn', type: 'button', onclick: () => openPage('s4', s.page) }, won ? 'Ler a solução completa' : 'Ler por que ' + s.name.split(' ')[0] + ' é inocente'))));
      result.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    draw();
    return [el('section', { class: 'section' }, el('h2', {}, 'Como funciona'), el('div', { class: 'rules' }, man.rules)),
      el('section', { class: 'section' }, el('h2', {}, 'Quem matou Otávio Ribeiro?'),
        el('p', { class: 'section-note' }, 'Toquem no suspeito que vocês acusam.'), grid, tally, result)];
  }

  // ---------- reset
  document.getElementById('resetBtn').onclick = async () => {
    if (await confirmBox('Recomeçar o caso neste aparelho? As etapas voltam a ficar trancadas e as acusações, as dicas e o caderno são apagados.', 'Recomeçar')) {
      state = { pw: {}, accused: [], dicas: {}, notes: { quadro: {}, text: '' } }; save();
      for (const k of Object.keys(keys)) delete keys[k];
      for (const k of Object.keys(manifests)) delete manifests[k];
      renderHome();
    }
  };
  document.getElementById('homeBtn').onclick = () => renderHome();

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
