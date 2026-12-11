// Sem eco — interface. Renderiza a visão que a sala manda para cada jogador.
(() => {
  'use strict';

  const $app = document.getElementById('app');
  const $toast = document.getElementById('toast');
  const params = new URLSearchParams(location.search);

  const S = {
    session: readSession(),
    state: null,
    net: null,
    offline: false,
    drafts: { name: localStorage.getItem('semeco:name') || '', code: (params.get('sala') || '').toUpperCase().slice(0, 4) },
    homeMode: params.get('sala') ? 'join' : 'create',
    createMode: localStorage.getItem('semeco:mode') === 'online' ? 'online' : 'mesa',
    homeError: '',
    pickSel: null,
    screenKey: '',
    seenDead: new Set(),
    busy: false,
    lastNeed: false,
  };

  // ---------- util ----------

  function readSession() {
    try { return JSON.parse(sessionStorage.getItem('semeco:session')) || null; } catch { return null; }
  }
  function saveSession(s) {
    S.session = s;
    if (s) sessionStorage.setItem('semeco:session', JSON.stringify(s));
    else sessionStorage.removeItem('semeco:session');
  }
  const h = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const initial = (name) => h((name || '?').trim().charAt(0).toUpperCase());

  function hashRot(id) {
    let x = 0;
    for (const ch of String(id)) x = (x * 31 + ch.charCodeAt(0)) | 0;
    return ((Math.abs(x) % 70) / 10 - 3.5).toFixed(1) + 'deg';
  }

  let toastTimer;
  function toast(msg) {
    $toast.textContent = msg;
    $toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $toast.classList.remove('show'), 2600);
  }

  const basePath = location.pathname.replace(/index\.html$/, '');
  const inviteUrl = (code) => `${location.origin}${basePath}?sala=${code}`;

  async function act(type, data = {}) {
    if (S.busy || !S.net) return;
    S.busy = true;
    try {
      await S.net.act({ type, ...data });
    } catch (e) {
      toast(e.message);
    } finally {
      S.busy = false;
    }
  }

  // ---------- conexão ----------
  // Quem cria a sala hospeda o jogo no próprio navegador; os outros se conectam nele.

  const handlers = {
    onView: (view) => {
      S.state = view;
      render();
    },
    onStatus: (ok) => {
      if (S.offline === !ok) return;
      S.offline = !ok;
      render();
    },
    onClosed: () => {
      S.homeError = 'A sala foi encerrada por quem criou.';
      leaveLocal();
    },
  };

  async function createRoom(name, mode) {
    const room = new SemEcoGame.Room(SEMECO_WORDS);
    room.mode = mode;
    const pid = room.join(name);
    const net = new SemEcoNet.HostNet(room, pid, handlers);
    S.net = net;
    await net.start(true);
    room.connect(pid);
    saveSession({ code: room.code, pid, host: true });
  }

  async function joinRoom(code, name) {
    const net = new SemEcoNet.ClientNet(code, handlers);
    S.net = net;
    const pid = await net.join(name, null);
    saveSession({ code, pid, host: false, name });
  }

  async function resume() {
    const s = S.session;
    try {
      if (s.host) {
        const saved = JSON.parse(sessionStorage.getItem('semeco:room') || 'null');
        if (!saved || saved.code !== s.code) throw new Error('Essa sala não existe mais. Crie uma nova.');
        const room = new SemEcoGame.Room(SEMECO_WORDS, saved);
        const net = new SemEcoNet.HostNet(room, s.pid, handlers);
        S.net = net;
        room.connect(s.pid);
        await net.start(false);
      } else {
        const net = new SemEcoNet.ClientNet(s.code, handlers);
        S.net = net;
        await net.join(s.name, s.pid);
      }
    } catch (e) {
      S.homeError = e.message;
      leaveLocal();
    }
  }

  function leaveLocal() {
    if (S.net) S.net.close();
    S.net = null;
    S.state = null;
    S.offline = false;
    S.homeMode = 'create';
    S.drafts.code = '';
    saveSession(null);
    history.replaceState(null, '', basePath);
    render();
  }

  // ---------- helpers de jogo ----------

  const meP = (st) => st.players.find((p) => p.id === st.me);
  const byId = (st, id) => st.players.find((p) => p.id === id);
  const firstName = (p) => h(p ? p.name : 'Alguém');

  function needsMe(st) {
    const g = st.me === st.guesserId;
    if (st.phase === 'pick') return g;
    if (st.phase === 'clues') return !g && !st.myClues;
    if (st.phase === 'review') return !g && !st.meReady;
    if (st.phase === 'guess') return g;
    return false;
  }

  function scoreTier(n, total) {
    if (n >= total) return 'Placar perfeito. Vocês leem pensamentos.';
    if (n === total - 1) return 'Incrível. Faltou um fio de cabelo.';
    if (n === total - 2) return 'Excelente sintonia de grupo.';
    if (n >= 9) return 'Mandaram muito bem.';
    if (n >= 7) return 'Bom jogo. Dá para subir esse número.';
    if (n >= 4) return 'Começo promissor. Mais uma?';
    return 'Esquenta feito. Agora vale a revanche.';
  }

  // ---------- componentes ----------

  function pipsView(st) {
    const pips = [];
    for (const e of st.history) {
      pips.push(e.outcome);
      if (e.burned === true) pips.push('burned');
      if (e.burned === 'success') {
        const i = pips.lastIndexOf('correct');
        if (i >= 0) pips[i] = 'burned';
        pips.push('burned');
      }
    }
    if (st.phase !== 'end' && st.phase !== 'lobby') pips.push('now');
    while (pips.length < st.total) pips.push('');
    const label = `${st.success} acertos de ${st.total} cartas`;
    const left = st.phase === 'end' ? 0 : st.deckLeft + 1;
    return `
      <div class="progress">
        <div class="progress-line"><span><b>${st.success}</b> ${st.success === 1 ? 'acerto' : 'acertos'}</span><span>${left} ${left === 1 ? 'carta restante' : 'cartas restantes'}</span></div>
        <ol class="pips" aria-label="${label}">${pips.slice(0, st.total).map((c) => `<li class="pip ${c}"></li>`).join('')}</ol>
      </div>`;
  }

  // Quem dá dica e está online, e quantos já deram pronto na conferência.
  function readyStats(st) {
    const givers = st.players.filter((p) => p.id !== st.guesserId && p.online);
    const ready = givers.filter((p) => p.ready);
    const missing = givers.filter((p) => !p.ready);
    return { total: givers.length, ready: ready.length, missing };
  }

  // Botão de pronto individual: só vai para o adivinhador quando todos confirmarem.
  function readyControl(st, placa) {
    const g = byId(st, st.guesserId);
    const r = readyStats(st);
    const count = `${r.ready} de ${r.total} ${r.total === 1 ? 'pronto' : 'prontos'}`;
    if (!st.meReady) {
      return `<button class="btn btn-go ${placa ? 'placa-btn' : 'btn-wide'}" data-action="ready">Pronto</button>
        <p class="${placa ? 'placa-count' : 'dock-note'}">Vai para ${firstName(g)} quando todo mundo der pronto. ${count}.</p>`;
    }
    const others = r.missing.filter((p) => p.id !== st.me).map((p) => h(p.name));
    const wait = others.length ? `Esperando ${others.join(', ')}` : 'Indo para ' + firstName(g);
    return placa
      ? `<span class="placa-wait">${wait}<span class="dots" aria-hidden="true"></span></span><button class="link placa-undo" data-action="unready">Desfazer pronto</button>`
      : `${waiting(wait)}<p class="dock-note">${count}. <button class="link" data-action="unready">Desfazer pronto</button></p>`;
  }

  function rosterView(st) {
    // Com muita gente, cada pessoa vira uma bolinha com a inicial para não empurrar o jogo para baixo.
    if (st.players.length > 6) {
      const clues = st.phase === 'clues';
      const review = st.phase === 'review';
      const givers = st.players.filter((p) => p.id !== st.guesserId);
      const done = givers.filter((p) => (review ? p.ready : p.submitted)).length;
      const ok = (p) => (clues && p.submitted) || (review && p.ready);
      const g = byId(st, st.guesserId);
      return `<div class="roster-compact">
        <ul class="roster mini-list" aria-label="Jogadores">${st.players
          .map((p) => {
            const isG = p.id === st.guesserId;
            const label = `${p.name}${p.id === st.me ? ' (você)' : ''}${isG ? ', adivinha' : clues ? (p.submitted ? ', pronto' : ', escrevendo') : review ? (p.ready ? ', pronto' : ', conferindo') : ''}`;
            const cls = ['mini', isG ? 'guesser' : '', p.online ? '' : 'off', (clues || review) && !isG ? (ok(p) ? 'done' : 'pending') : '', p.id === st.me ? 'me' : ''].filter(Boolean).join(' ');
            return `<li class="${cls}" title="${h(label)}" aria-label="${h(label)}"><span class="dot" style="--c:${p.color}">${ok(p) ? '✓' : initial(p.name)}</span></li>`;
          })
          .join('')}</ul>
        <p class="roster-note"><b>${firstName(g)}</b> adivinha${clues ? `. ${done} de ${givers.length} dicas prontas` : review ? `. ${done} de ${givers.length} prontos` : ''}.</p>
      </div>`;
    }
    return `<ul class="roster" aria-label="Jogadores">${st.players
      .map((p) => {
        const g = p.id === st.guesserId;
        let tag = '';
        if (g) tag = 'adivinha';
        else if (st.phase === 'clues') tag = p.submitted ? 'pronto' : 'escrevendo';
        else if (st.phase === 'review') tag = p.ready ? 'pronto' : 'conferindo';
        const me = p.id === st.me ? ' (você)' : '';
        return `<li class="who${g ? ' guesser' : ''}${p.online ? '' : ' off'}"><span class="dot" style="--c:${p.color}">${p.submitted || p.ready ? '✓' : ''}</span>${h(p.name)}${me}${tag ? ` <span class="tag">${tag}</span>` : ''}</li>`;
      })
      .join('')}</ul>`;
  }

  function cardView(words, picked) {
    return `<div class="card on-paper ${picked ? 'has-pick' : ''}"><ol>${words
      .map((w, i) => `<li class="${picked === i + 1 ? 'picked' : ''}"><span class="n">${i + 1}</span><span class="w">${h(w)}</span></li>`)
      .join('')}</ol></div>`;
  }

  const REASONS = { repetida: 'repetida', secreta: 'é a palavra', manual: 'cortada', vazia: 'vazia' };
  const SCRIBBLE = `<path d="M6 30 L94 14 M4 52 L96 30 M8 74 L92 50 M10 92 L88 72" />`;

  function noteView(c, st, opts = {}) {
    const p = byId(st, c.pid);
    const color = p ? p.color : '#FFD84D';
    const style = `--c:${color};--r:${hashRot(c.id)}`;
    const by = `<span class="by">${h(c.author || (p && p.name))}</span>`;
    if (c.canceled && c.text == null) {
      return `<div class="note hidden-note" style="--r:${hashRot(c.id)}"><span class="txt">anulada</span>${by}</div>`;
    }
    let scribble = '';
    if (c.canceled) {
      const fresh = !S.seenDead.has(c.id);
      S.seenDead.add(c.id);
      scribble = `<svg class="scribble${fresh ? ' draw' : ''}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${SCRIBBLE}</svg><span class="why">${REASONS[c.reason] || 'anulada'}</span>`;
    } else {
      S.seenDead.delete(c.id);
    }
    const inner = `<span class="txt">${h(c.text)}</span>${scribble}${by}`;
    const aria = `${h(c.text)}, de ${h(c.author)}${c.canceled ? ', anulada' : ''}`;
    if (opts.toggle) {
      return `<button class="note${c.canceled ? ' dead' : ''}" style="${style}" data-action="toggle" data-id="${h(c.id)}" aria-pressed="${c.canceled}" aria-label="${aria}. Tocar para ${c.canceled ? 'restaurar' : 'anular'}">${inner}</button>`;
    }
    return `<div class="note${c.canceled ? ' dead' : ''}" style="${style}" aria-label="${aria}">${inner}</div>`;
  }

  function notesView(st, opts) {
    if (!st.clues || st.clues.length === 0) return `<p class="hint">Ninguém mandou dica nesta rodada.</p>`;
    return `<div class="notes">${st.clues.map((c) => noteView(c, st, opts)).join('')}</div>`;
  }

  function dock(inner) {
    return `<footer class="dock"><div class="dock-inner">${inner}</div></footer>`;
  }
  const waiting = (txt) => `<div class="waiting-text">${txt}<span class="dots" aria-hidden="true"></span></div>`;

  const MODES = {
    mesa: { name: 'Na mesa', desc: 'Cada um vira o celular com a dica e vocês cortam as repetidas juntos.' },
    online: { name: 'Tudo online', desc: 'O app corta as repetidas e quem adivinha lê as dicas no próprio celular.' },
  };

  function modePicker(current, action) {
    return `<div class="seg" role="radiogroup" aria-label="Como vão jogar">${Object.entries(MODES)
      .map(([k, m]) => `<button type="button" class="seg-opt" role="radio" aria-checked="${current === k}" data-action="${action}" data-mode="${k}"><b>${m.name}</b><small>${m.desc}</small></button>`)
      .join('')}</div>`;
  }

  // Placa: o celular vira na horizontal e mostra a dica grande para a mesa.
  function placaView(st, editable) {
    const me = meP(st);
    const g = byId(st, st.guesserId);
    const mine = (st.clues || []).filter((c) => c.pid === st.me);
    const cut = (st.clues || []).filter((c) => c.canceled).length;
    const words = mine.length
      ? mine
          .map((c) => {
            if (!editable && c.canceled) return `<div class="pw gone"><span class="pw-tag">cortada</span></div>`;
            let scribble = '';
            if (c.canceled) {
              const fresh = !S.seenDead.has(c.id);
              S.seenDead.add(c.id);
              scribble = `<svg class="scribble${fresh ? ' draw' : ''}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${SCRIBBLE}</svg>`;
            } else {
              S.seenDead.delete(c.id);
            }
            const txt = `<span class="pw-txt" data-fit>${h(c.text)}</span>${scribble}`;
            return editable
              ? `<button class="pw${c.canceled ? ' cut' : ''}" data-action="toggle" data-id="${h(c.id)}" aria-pressed="${c.canceled}" aria-label="${h(c.text)}. Tocar para ${c.canceled ? 'trazer de volta' : 'cortar'}">${txt}</button>`
              : `<div class="pw">${txt}</div>`;
          })
          .join('')
      : `<div class="pw gone"><span class="pw-tag">Você ficou sem dica nesta rodada</span></div>`;
    const bar = editable
      ? `<p class="placa-help">Comparem os celulares. Se a sua for igual ou da mesma família de outra, toque nela para cortar.${cut ? ` <b>${cut} ${cut === 1 ? 'cortada' : 'cortadas'} na mesa.</b>` : ''}</p>
         <div class="placa-ready">${readyControl(st, true)}</div>`
      : `<p class="placa-help">Vire o celular para ${firstName(g)} ler. O palpite é falado em voz alta.</p><span class="placa-wait">Esperando ${firstName(g)}<span class="dots" aria-hidden="true"></span></span>`;
    return `
      <div class="placa-wrap" style="--c:${me.color}">
        <div class="placa">
          <div class="placa-top"><span class="dot" style="--c:${me.color}">${initial(me.name)}</span>${h(me.name)}<span class="placa-for">dica para ${firstName(g)}</span></div>
          <div class="placa-words n${Math.max(1, mine.length)}">${words}</div>
          <div class="placa-bar">${bar}</div>
        </div>
      </div>`;
  }

  // ---------- telas ----------

  function homeView() {
    const d = S.drafts;
    const join = S.homeMode === 'join';
    return `
      <header class="hero">
        <h1 class="logo">Sem eco</h1>
        <div class="echoes" aria-hidden="true"><span>eco</span><span>eco</span><span>eco</span></div>
        <p class="tagline">Todo mundo escreve <b>uma palavra</b> de dica. Se duas forem iguais, as duas somem. Uma pessoa tenta adivinhar.</p>
      </header>
      <form class="panel home-form" data-form="home" novalidate>
        <label class="field"><span>Seu nome</span>
          <input class="input" data-draft="name" maxlength="18" autocomplete="nickname" placeholder="Como te chamam?" enterkeyhint="go" value="${h(d.name)}">
        </label>
        ${join ? `
          <label class="field"><span>Código da sala</span>
            <input class="input input-code" data-draft="code" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD" enterkeyhint="go" value="${h(d.code)}">
          </label>` : ''}
        ${join ? '' : `<div class="field"><span>Como vão jogar</span>${modePicker(S.createMode, 'createMode')}</div>`}
        ${S.homeError ? `<p class="err" role="alert">${h(S.homeError)}</p>` : ''}
        <div class="split">
          ${join
            ? `<button class="btn btn-go btn-wide" type="submit">Entrar na sala</button>
               <div class="or">ou</div>
               <button class="btn btn-paper btn-wide" type="button" data-action="mode" data-mode="create">Criar uma sala nova</button>`
            : `<button class="btn btn-go btn-wide" type="submit">Criar sala</button>
               <div class="or">ou</div>
               <button class="btn btn-paper btn-wide" type="button" data-action="mode" data-mode="join">Entrar com código</button>`}
        </div>
      </form>
      <details class="howto">
        <summary>Como se joga</summary>
        <ol class="steps">
          <li>Cada pessoa abre o site no próprio celular e entra na mesma sala. Precisa de 3 ou mais.</li>
          <li>Na sua vez, você escolhe um número de 1 a 5 sem ver a carta. Os outros veem as palavras e qual você escolheu.</li>
          <li>Cada um escreve uma dica de uma palavra só, em segredo. Com 3 pessoas, cada um escreve duas.</li>
          <li>Todo mundo vira o celular na horizontal e compara as dicas. As iguais ou da mesma família são cortadas.</li>
          <li>Quem adivinha olha só as dicas que sobraram e dá um palpite. Errar custa duas cartas; passar custa uma.</li>
          <li>São 13 cartas. O placar final é quantas vocês acertaram juntos.</li>
        </ol>
      </details>`;
  }

  function lobbyView(st) {
    const isHost = st.me === st.hostId;
    const host = byId(st, st.hostId);
    const online = st.players.filter((p) => p.online).length;
    const missing = Math.max(0, st.minPlayers - online);
    return `
      <section class="stage">
        <h2>Chame a galera</h2>
        <p class="lead">Quem for jogar entra pelo link ou digita o código no site.${isHost ? ' Deixe esta página aberta: a sala roda no seu celular.' : ''}</p>
        <div class="code-tiles" aria-label="Código da sala ${st.code.split('').join(' ')}">${st.code.split('').map((c) => `<span>${c}</span>`).join('')}</div>
        <div class="block"><button class="btn btn-line" data-action="share">Enviar convite</button></div>
        <div class="block">
          <p class="section-title">Como vão jogar</p>
          ${isHost ? modePicker(st.mode, 'setMode') : `<p class="mode-line"><b>${MODES[st.mode].name}.</b> ${MODES[st.mode].desc}</p>`}
        </div>
        <div class="block">
          <p class="section-title">${st.players.length} ${st.players.length === 1 ? 'pessoa na sala' : 'pessoas na sala'}</p>
          <ul class="people">${st.players
            .map((p) => `<li class="${p.online ? '' : 'off'}"><span class="dot" style="--c:${p.color}">${initial(p.name)}</span>${h(p.name)}<span class="meta">${[p.id === st.me ? 'você' : '', p.id === st.hostId ? 'criou a sala' : '', p.online ? '' : 'desconectado'].filter(Boolean).join(', ')}</span></li>`)
            .join('')}</ul>
        </div>
      </section>
      ${dock(
        isHost
          ? `<button class="btn btn-go btn-wide" data-action="start" ${missing ? 'disabled' : ''}>${missing ? `Falta${missing > 1 ? 'm' : ''} ${missing} ${missing > 1 ? 'pessoas' : 'pessoa'} para começar` : 'Começar partida'}</button>`
          : waiting(`Esperando ${firstName(host)} começar`)
      )}`;
  }

  function pickView(st) {
    const g = byId(st, st.guesserId);
    if (st.me === st.guesserId) {
      const sel = S.pickSel;
      return `
        <section class="stage">
          <h2>Sua vez de adivinhar</h2>
          <p class="lead">Escolha um número. Você não vê a carta; os outros vão te dar dicas para a palavra desse número.</p>
          <div class="block backs" role="group" aria-label="Escolha um número de 1 a 5">
            ${[1, 2, 3, 4, 5].map((n) => `<button class="back" data-action="sel" data-n="${n}" aria-pressed="${sel === n}"><span>${n}</span></button>`).join('')}
          </div>
        </section>
        ${dock(`<button class="btn btn-go btn-wide" data-action="pick" ${sel ? '' : 'disabled'}>${sel ? `Escolher o número ${sel}` : 'Toque num número'}</button>`)}`;
    }
    return `
      <section class="stage">
        <h2>${firstName(g)} está escolhendo um número</h2>
        <p class="lead">Esta é a carta. Nada de ler em voz alta.</p>
        <div class="block">${cardView(st.card, null)}</div>
      </section>
      ${dock(waiting(`Esperando ${firstName(g)}`))}`;
  }

  function cluesView(st) {
    const g = byId(st, st.guesserId);
    const givers = st.players.filter((p) => p.id !== st.guesserId);
    if (st.me === st.guesserId) {
      const done = givers.filter((p) => p.submitted).length;
      return `
        <section class="stage">
          <h2>Você escolheu o número ${st.number}</h2>
          <p class="lead">Os outros estão escrevendo as dicas. ${done} de ${givers.length} ${givers.length === 1 ? 'pronta' : 'prontas'}.</p>
          <div class="block notes">
            ${givers.map((p) => `<div class="note blank${p.submitted ? ' done' : ''}" style="--c:${p.color};--r:${hashRot(p.id)}"><span class="txt">${p.submitted ? 'pronto' : 'escrevendo'}</span><span class="by">${h(p.name)}</span></div>`).join('')}
          </div>
        </section>
        ${dock(waiting('Aguardando as dicas'))}`;
    }
    const me = meP(st);
    const two = st.perPlayer === 2;
    const head = `
      <h2>Dê ${two ? 'duas dicas' : 'uma dica'} para ${firstName(g)}</h2>
      <p class="lead">A palavra é <b>${h(st.secret)}</b>. ${two ? 'Cada dica precisa ser uma palavra só.' : 'Uma palavra só.'} Se alguém escrever igual, as duas somem.</p>
      <div class="block">${cardView(st.card, st.number)}</div>`;
    if (st.myClues) {
      const waitingFor = givers.filter((p) => !p.submitted && p.online);
      return `
        <section class="stage">
          ${head}
          <div class="block notes">${st.myClues.map((t, i) => `<div class="note" style="--c:${me.color};--r:${hashRot(st.me + i)}"><span class="txt">${h(t)}</span><span class="by">você</span></div>`).join('')}</div>
          <p class="sent"><b>Dica enviada.</b> Dá para trocar até todos mandarem. <button class="link" data-action="unclue">Trocar dica</button></p>
        </section>
        ${dock(waiting(waitingFor.length ? `Faltam ${waitingFor.map((p) => h(p.name)).join(', ')}` : 'Juntando as dicas'))}`;
    }
    return `
      <section class="stage">
        ${head}
        <form class="block write-grid" id="clueForm" data-form="clue" novalidate>
          ${Array.from({ length: st.perPlayer }, (_, i) => `
            <label class="note note-input" style="--c:${me.color};--r:${i ? '2deg' : '-1.5deg'}">
              <span class="sr">${two ? `Dica ${i + 1}` : 'Sua dica'}</span>
              <input data-draft="clue${i}" maxlength="28" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="${i + 1 < st.perPlayer ? 'next' : 'send'}" placeholder="${two ? `dica ${i + 1}` : 'sua dica'}">
              <span class="by">você</span>
            </label>`).join('')}
        </form>
      </section>
      ${dock(`<button class="btn btn-go btn-wide" type="submit" form="clueForm">${two ? 'Enviar dicas' : 'Enviar dica'}</button>`)}`;
  }

  function reviewView(st) {
    const g = byId(st, st.guesserId);
    if (st.me === st.guesserId) {
      return `
        <section class="stage">
          <h2>${st.mode === 'mesa' ? 'Não olhe ainda' : 'Conferindo as dicas'}</h2>
          <p class="lead">${st.mode === 'mesa' ? 'A galera está comparando as dicas e cortando as repetidas. Você vai ler nos celulares deles.' : 'O grupo está tirando as dicas repetidas antes de te mostrar.'}</p>
          <div class="block notes">${Array.from({ length: st.clueCount }, (_, i) => `<div class="note blank done" style="--c:#DADDF5;--r:${hashRot('r' + i)}"><span class="txt">?</span></div>`).join('')}</div>
        </section>
        ${dock(waiting(`${readyStats(st).ready} de ${readyStats(st).total} prontos`))}`;
    }
    if (st.mode === 'mesa') return placaView(st, true);
    const dead = (st.clues || []).filter((c) => c.canceled).length;
    return `
      <section class="stage">
        <h2>Confiram as dicas</h2>
        <p class="lead">Iguais ou da mesma família (tipo “pão” e “pãozinho”) se anulam. Toque numa dica para anular ou trazer de volta. ${st.clues.length - dead} de ${st.clues.length} vão para ${firstName(g)}.</p>
        <p class="secret-chip">Palavra <b>${h(st.secret)}</b></p>
        <div class="block">${notesView(st, { toggle: true })}</div>
      </section>
      ${dock(readyControl(st, false))}`;
  }

  function guessView(st) {
    const g = byId(st, st.guesserId);
    if (st.me === st.guesserId) {
      const mesa = st.mode === 'mesa';
      const alive = mesa ? st.aliveCount : st.clues.filter((c) => !c.canceled).length;
      const title = alive ? (mesa ? 'Olhe os celulares' : 'Qual é a palavra?') : mesa ? 'Todas as dicas foram cortadas' : 'Todas as dicas se anularam';
      const lead = !alive
        ? 'Sem dicas, só resta passar esta carta.'
        : mesa
          ? `${alive} de ${st.clueCount} ${st.clueCount === 1 ? 'dica sobrou' : 'dicas sobraram'}. Leia nos celulares da galera e fale seu palpite em voz alta. Você tem um só. Depois marque aqui o que a galera disse.`
          : 'Você tem um palpite só.';
      if (mesa) {
        return `
        <section class="stage">
          <h2>${title}</h2>
          <p class="lead">${lead}</p>
        </section>
        ${dock(alive
          ? `<div class="dock-row dock-row-even"><button class="btn btn-paper" data-action="judge" data-outcome="wrong">Errei</button><button class="btn btn-go" data-action="judge" data-outcome="correct">Acertei</button></div>
             <button class="btn btn-line btn-wide" data-action="judge" data-outcome="skip">Passar sem chutar</button>
             <p class="dock-note">Passar perde só esta carta. Errar perde esta e mais uma.</p>`
          : `<button class="btn btn-go btn-wide" data-action="judge" data-outcome="skip">Passar a carta</button>`)}`;
      }
      return `
        <section class="stage">
          <h2>${title}</h2>
          <p class="lead">${lead}</p>
          ${mesa ? '' : `<div class="block">${notesView(st)}</div>`}
          ${alive ? `<form class="block" id="guessForm" data-form="guess" novalidate><label class="sr" for="guessIn">Seu palpite</label><input id="guessIn" class="guess-input" data-draft="guess" maxlength="28" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="send" placeholder="seu palpite"></form>` : ''}
        </section>
        ${dock(alive
          ? `<div class="dock-row"><button class="btn btn-line" data-action="pass">Passar</button><button class="btn btn-go" type="submit" form="guessForm">Chutar</button></div><p class="dock-note">Passar perde só esta carta. Errar perde esta e mais uma.</p>`
          : `<button class="btn btn-go btn-wide" data-action="pass">Passar a carta</button>`)}`;
    }
    if (st.mode === 'mesa') return placaView(st, false);
    return `
      <section class="stage">
        <h2>${firstName(g)} está pensando</h2>
        <p class="lead">Silêncio e cara de paisagem.</p>
        <p class="secret-chip">Palavra <b>${h(st.secret)}</b></p>
        <div class="block">${notesView(st)}</div>
      </section>
      ${dock(waiting(`Esperando o palpite de ${firstName(g)}`))}`;
  }

  function resultView(st) {
    const g = byId(st, st.guesserId);
    const isG = st.me === st.guesserId;
    const o = st.outcome;
    const label = { correct: 'Acertou!', wrong: 'Errou', skip: 'Passou' }[o];
    let cost = '';
    if (o === 'correct') cost = 'Mais um acerto para o grupo.';
    if (o === 'skip') cost = 'Perdem só esta carta.';
    if (o === 'wrong') cost = st.deckLeft > 0 ? 'Perdem esta carta e a próxima do monte.' : st.success > 0 ? 'Era a última carta: perdem um acerto.' : 'Perdem esta carta.';
    let said;
    if (st.spoken) said = `${isG ? 'Você falou o palpite' : `${firstName(g)} falou o palpite`} em voz alta.`;
    else if (st.guess == null) said = `${isG ? 'Você passou' : `${firstName(g)} passou`}.`;
    else said = `${isG ? 'Você chutou' : `${firstName(g)} chutou`} <q>${h(st.guess)}</q>`;
    const canOverride = !isG && st.autoOutcome !== 'skip' && !st.spoken;
    const last = st.deckLeft === 0 || (o === 'wrong' && st.deckLeft === 1);
    return `
      <section class="stage">
        <div class="verdict ${o}">
          <span class="label">${label}</span>
          <p class="big">${h(st.secret)}</p>
          <p class="said">${said}</p>
          <p class="cost">${cost}</p>
          ${canOverride ? `<button class="link" data-action="override">${o === 'correct' ? (st.autoOutcome === 'correct' ? 'Contar como erro' : 'Voltar para erro') : 'Foi quase igual, contar como acerto'}</button>` : ''}
        </div>
        <div class="block">${cardView(st.card, st.number)}</div>
        <div class="block">${notesView(st)}</div>
      </section>
      ${dock(`<button class="btn btn-go btn-wide" data-action="next">${last ? 'Ver placar final' : 'Próxima carta'}</button>`)}`;
  }

  function endView(st) {
    const isHost = st.me === st.hostId;
    const host = byId(st, st.hostId);
    const OL = { correct: 'acertou', wrong: 'errou', skip: 'passou' };
    return `
      <section class="stage final">
        <p class="score">${st.success}<small>/${st.total}</small></p>
        <h2>${scoreTier(st.success, st.total)}</h2>
        <ol class="history">${st.history
          .map((e) => `<li><span class="hw">${h(e.word)}</span><span class="hm">${h(e.guesser)}${e.guess ? `: “${h(e.guess)}”` : ''}${e.burned ? ' (levou mais uma carta)' : ''}</span><span class="ho ${e.outcome}">${OL[e.outcome]}</span></li>`)
          .join('')}</ol>
      </section>
      ${dock(isHost ? `<button class="btn btn-go btn-wide" data-action="restart">Jogar de novo</button>` : waiting(`Esperando ${firstName(host)} começar outra`))}`;
  }

  function gameView(st) {
    const inGame = !['lobby'].includes(st.phase);
    const isHost = st.me === st.hostId;
    const g = byId(st, st.guesserId);
    const showSkip = isHost && g && !g.online && ['pick', 'clues', 'review', 'guess'].includes(st.phase);
    let body = '';
    switch (st.phase) {
      case 'lobby': body = lobbyView(st); break;
      case 'pick': body = pickView(st); break;
      case 'clues': body = cluesView(st); break;
      case 'review': body = reviewView(st); break;
      case 'guess': body = guessView(st); break;
      case 'result': body = resultView(st); break;
      case 'end': body = endView(st); break;
    }
    return `
      <header class="topbar">
        <button class="roomchip" data-action="share" aria-label="Sala ${h(st.code)}. Tocar para enviar convite">Sala <b>${h(st.code)}</b></button>
        ${S.offline ? '<span class="conn">Reconectando…</span>' : ''}
        <button class="leave" data-action="leave">Sair</button>
      </header>
      ${inGame ? pipsView(st) : ''}
      ${inGame && st.phase !== 'end' ? rosterView(st) : ''}
      ${showSkip ? `<div class="banner">${firstName(g)} saiu da conexão. <button class="link" data-action="skipTurn">Pular a vez</button></div>` : ''}
      ${body}`;
  }

  // ---------- render ----------

  function render() {
    const st = S.state;
    const active = document.activeElement;
    const focusKey = active && active.dataset ? active.dataset.draft : null;
    const sel = focusKey ? [active.selectionStart, active.selectionEnd] : null;

    let key;
    let html;
    if (!S.session) {
      key = 'home';
      html = homeView();
    } else if (!st) {
      key = 'loading';
      html = `<div class="loading">Entrando na sala…</div>`;
    } else {
      key = `${st.phase}:${st.round}:${st.phase === 'clues' && st.myClues ? 'sent' : ''}`;
      html = gameView(st);
    }

    const changed = key !== S.screenKey;
    const roundTag = st ? `${st.round}:${st.history.length}` : '';
    if (st && roundTag !== S.roundTag) {
      S.roundTag = roundTag;
      S.pickSel = null;
      S.seenDead.clear();
      delete S.drafts.guess;
      delete S.drafts.clue0;
      delete S.drafts.clue1;
    }
    S.screenKey = key;

    $app.innerHTML = html;
    document.body.classList.toggle('has-placa', Boolean($app.querySelector('.placa-wrap')));
    fitPlacas();
    const stage = $app.querySelector('.stage, .hero');
    if (changed && stage) {
      stage.classList.add('enter');
      window.scrollTo({ top: 0 });
    }

    // restaura rascunhos e foco
    $app.querySelectorAll('[data-draft]').forEach((el) => {
      const k = el.dataset.draft;
      if (S.drafts[k] != null) el.value = S.drafts[k];
    });
    if (focusKey) {
      const el = $app.querySelector(`[data-draft="${focusKey}"]`);
      if (el) {
        el.focus({ preventScroll: true });
        try { el.setSelectionRange(sel[0], sel[1]); } catch { /* ignore */ }
      }
    } else if (changed) {
      const first = $app.querySelector('form[data-form="clue"] input, #guessIn');
      if (first && matchMedia('(pointer: fine)').matches) first.focus({ preventScroll: true });
    }

    if (st) {
      const isReady = st.phase === 'review' && st.meReady;
      if (S.wasReady && st.phase === 'review' && !st.meReady && !S.selfUnready) toast('Uma dica mudou. Confira e dê pronto de novo.');
      if (!isReady) S.selfUnready = false;
      S.wasReady = isReady;
      const need = needsMe(st);
      document.title = need ? '• Sua vez — Sem eco' : `Sala ${st.code} — Sem eco`;
      if (need && !S.lastNeed && navigator.vibrate) navigator.vibrate(35);
      S.lastNeed = need;
    } else {
      document.title = 'Sem eco';
    }
  }

  // ---------- eventos ----------

  document.addEventListener('input', (e) => {
    const k = e.target.dataset && e.target.dataset.draft;
    if (!k) return;
    if (k === 'code') {
      const v = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
      if (v !== e.target.value) e.target.value = v;
    }
    if (k.startsWith('clue') || k === 'guess') {
      // uma palavra: troca espaço por nada enquanto digita
      const v = e.target.value.replace(/\s+/g, '');
      if (v !== e.target.value) {
        e.target.value = v;
        toast('Uma palavra só, sem espaço.');
      }
    }
    S.drafts[k] = e.target.value;
  });

  document.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target.dataset.form;
    if (form === 'home') {
      const name = (S.drafts.name || '').trim();
      if (!name) {
        S.homeError = 'Escreva seu nome para entrar.';
        render();
        $app.querySelector('[data-draft="name"]').focus();
        return;
      }
      localStorage.setItem('semeco:name', name);
      if (S.busy) return;
      const btn = e.target.querySelector('[type="submit"]');
      const label = btn.textContent;
      S.busy = true;
      btn.disabled = true;
      btn.textContent = S.homeMode === 'join' ? 'Procurando a sala…' : 'Abrindo a sala…';
      try {
        if (S.homeMode === 'join') {
          const code = (S.drafts.code || '').trim();
          if (code.length !== 4) throw new Error('O código tem 4 letras.');
          await joinRoom(code, name);
        } else {
          await createRoom(name, S.createMode);
        }
        S.homeError = '';
        history.replaceState(null, '', `${basePath}?sala=${S.session.code}`);
      } catch (err) {
        if (S.net) S.net.close();
        S.net = null;
        S.homeError = err.message;
      } finally {
        S.busy = false;
        btn.disabled = false;
        btn.textContent = label;
      }
      render();
    }
    if (form === 'clue') {
      const st = S.state;
      const texts = Array.from({ length: st.perPlayer }, (_, i) => (S.drafts[`clue${i}`] || '').trim());
      const empty = texts.findIndex((t) => !t);
      if (empty >= 0) {
        if (st.perPlayer === 2 && empty === 1 && texts[0]) {
          $app.querySelector('[data-draft="clue1"]').focus();
          return;
        }
        toast(st.perPlayer === 2 ? 'Escreva as duas dicas.' : 'Escreva sua dica.');
        return;
      }
      if (st.perPlayer === 2 && texts[0].toLowerCase() === texts[1].toLowerCase()) {
        toast('As duas dicas são iguais. Troque uma delas.');
        return;
      }
      document.activeElement && document.activeElement.blur();
      await act('clue', { texts });
    }
    if (form === 'guess') {
      const text = (S.drafts.guess || '').trim();
      if (!text) return toast('Escreva seu palpite.');
      document.activeElement && document.activeElement.blur();
      await act('guess', { text });
    }
  });

  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    const st = S.state;
    switch (a) {
      case 'mode':
        S.homeMode = el.dataset.mode;
        S.homeError = '';
        render();
        if (S.homeMode === 'join') $app.querySelector('[data-draft="code"]').focus();
        break;
      case 'share': {
        const url = inviteUrl(st.code);
        if (navigator.share) {
          try { await navigator.share({ title: 'Sem eco', text: `Bora jogar? Sala ${st.code}`, url }); return; } catch { /* cancelado */ }
        }
        try {
          await navigator.clipboard.writeText(url);
          toast('Link do convite copiado.');
        } catch {
          toast(url);
        }
        break;
      }
      case 'leave':
        if (S.session.host) {
          if (!confirm('Encerrar a sala? Ela roda no seu celular, então acaba para todo mundo.')) return;
          leaveLocal();
        } else {
          if (!confirm('Sair desta sala?')) return;
          act('leave').finally(leaveLocal);
        }
        break;
      case 'createMode':
        S.createMode = el.dataset.mode;
        localStorage.setItem('semeco:mode', S.createMode);
        render();
        break;
      case 'setMode':
        act('setMode', { mode: el.dataset.mode });
        break;
      case 'sel':
        S.pickSel = Number(el.dataset.n);
        render();
        break;
      case 'pick':
        if (S.pickSel) act('pick', { number: S.pickSel });
        break;
      case 'unclue':
        (st.myClues || []).forEach((t, i) => { S.drafts[`clue${i}`] = t; });
        act('unclue');
        break;
      case 'toggle':
        S.selfUnready = true; // foi você que mudou: não precisa avisar
        act('toggle', { id: el.dataset.id });
        break;
      case 'next':
        act('next', { round: st.round });
        break;
      case 'ready':
        act('ready', { ready: true });
        break;
      case 'unready':
        S.selfUnready = true;
        act('ready', { ready: false });
        break;
      case 'judge': {
        const o = el.dataset.outcome;
        if (o === 'skip' && st.aliveCount > 0 && !confirm('Passar esta carta? Vocês perdem só ela.')) return;
        act('judge', { outcome: o });
        break;
      }
      case 'pass':
        if (st.clues.some((c) => !c.canceled) && !confirm('Passar esta carta? Vocês perdem só ela.')) return;
        act('pass');
        break;
      default:
        act(a);
    }
  });

  // Ajusta o tamanho da dica para ocupar a placa toda.
  function fitPlacas() {
    $app.querySelectorAll('[data-fit]').forEach((el) => {
      const box = el.parentElement;
      const W = box.clientWidth * 0.9;
      const H = box.clientHeight * 0.82;
      el.style.fontSize = '100px';
      const size = Math.min((100 * W) / el.scrollWidth, (100 * H) / el.scrollHeight, 300);
      el.style.fontSize = `${Math.max(22, Math.floor(size))}px`;
    });
  }
  window.addEventListener('resize', fitPlacas);
  window.addEventListener('orientationchange', () => setTimeout(fitPlacas, 200));
  if (document.fonts) document.fonts.ready.then(fitPlacas);

  // Mantém a tela acesa enquanto o celular está na mesa.
  let wakeLock = null;
  async function keepAwake() {
    if (!S.session || wakeLock || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { /* sem permissão: tudo bem */ }
  }
  document.addEventListener('visibilitychange', keepAwake);
  document.addEventListener('pointerdown', keepAwake);

  // ---------- início ----------

  render();
  if (S.session) resume();
})();
