// Sem eco — interface. Renderiza a visão de cada jogador a partir da sala compartilhada.
(() => {
  'use strict';

  const $app = document.getElementById('app');
  const $toast = document.getElementById('toast');
  const params = new URLSearchParams(location.search);

  const S = {
    room: null, // sala aberta (salas.js)
    state: null, // visão deste jogador
    joining: null, // { name } enquanto procura a sala para entrar
    claim: null, // jogador com o mesmo nome: "é você?"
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

  const h = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const initial = (name) => h((name || '?').trim().charAt(0).toUpperCase());

  function hashRot(id) {
    let x = 0;
    for (const ch of String(id)) x = (x * 31 + ch.charCodeAt(0)) | 0;
    return ((Math.abs(x) % 70) / 10 - 3.5).toFixed(1) + 'deg';
  }

  let toastTimer;
  const phaseKey = () => (S.state ? S.state.round : null);
  // Confirmação dentro da página: o confirm() nativo é bloqueado em alguns navegadores embutidos
  // (link aberto dentro de outro app) e a pergunta some sem a pessoa conseguir responder.
  // A resposta só vale para o momento da pergunta: se a partida andou enquanto a caixa estava
  // aberta, o "Sim" não faz nada (a ação sairia carimbada com a fase nova).
  // anyPhase: perguntas que não dependem da fase (sair, tirar alguém, coisas só deste celular).
  function ask(message, okLabel = 'Sim', { anyPhase = false } = {}) {
    const at = phaseKey();
    return new Promise((resolve) => {
      const d = document.createElement('dialog');
      if (typeof d.showModal !== 'function') return resolve(confirm(message)); // navegador sem <dialog>
      d.className = 'ask-dialog';
      d.innerHTML = '<p class="ask-msg"></p><div class="ask-actions"><button class="btn btn-line" type="button" value="no">Cancelar</button><button class="btn btn-go" type="button" value="yes"></button></div>';
      d.querySelector('.ask-msg').textContent = message;
      d.querySelector('[value=yes]').textContent = okLabel;
      d.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (b) return d.close(b.value);
        const r = d.getBoundingClientRect();
        const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        if (!inside) d.close('no'); // tocou fora da caixa
      });
      d.addEventListener('close', () => {
        d.remove();
        const yes = d.returnValue === 'yes';
        const moved = !anyPhase && phaseKey() !== at;
        if (yes && moved) toast('A partida andou enquanto você decidia. Confira e tente de novo.');
        resolve(yes && !moved);
      });
      document.body.append(d);
      d.showModal();
      d.querySelector('[value=no]').focus(); // Enter sem querer não confirma nada destrutivo
    });
  }

  function toast(msg) {
    $toast.textContent = msg;
    $toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $toast.classList.remove('show'), 2600);
  }

  const basePath = location.pathname.replace(/index\.html$/, '');
  const passaBtn = (id) => (window.Mesa ? Mesa.botaoPassa(id, 'kick-btn') : ''); // "Passar a organização", só para quem organiza
  const trocaBtn = (cls) => (window.Mesa ? Mesa.botao(cls) : ''); // "Trocar de jogo"
  const inviteUrl = (code) => `${location.origin}${basePath}?sala=${code}`;

  function act(type, data) {
    if (!S.room) return;
    try {
      // toda ação diz de qual rodada ela é (as regras recusam ação de rodada que já passou)
      S.room.act(type, { round: S.state ? S.state.round : 0, ...data });
    } catch (e) {
      toast(e.message);
    }
  }

  // ---------- sala ----------
  // A partida vive em todos os celulares (biblioteca salas.js, em vendor/): ninguém precisa ficar
  // com a página aberta, quem fecha a aba volta como o mesmo jogador, e quem some vira ausente
  // para o jogo não ficar esperando.

  const GAME = SemEcoGame.definition(SEMECO_WORDS);
  const RESUME_MS = 12 * 60 * 60 * 1000;

  function roomOptions() {
    // Para testar com um retransmissor local: ?brokers=ws://localhost:3901/mqtt (só em localhost).
    // ?away=5 encurta o tempo até alguém virar ausente (segundos), também só para testes locais.
    if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return {};
    const opts = {};
    if (params.get('brokers')) opts.brokers = params.get('brokers').split(',');
    if (params.get('away')) opts.awayAfterMs = Number(params.get('away')) * 1000;
    return opts;
  }

  function openRoom(code, joining) {
    closeRoom();
    const room = new Salas.Room(GAME, code, roomOptions());
    S.room = room;
    S.joining = joining || null;
    room.subscribe(onRoomChange);
    if (window.Mesa) Mesa.conecta(GAME.id, room, { convite: inviteUrl(room.code) });
    room.start().catch((e) => {
      if (S.room === room) goHome('', e.message);
    });
    const keep = ['brokers', 'away'].filter((k) => params.get(k)).map((k) => `&${k}=${encodeURIComponent(params.get(k))}`).join('');
    history.replaceState(null, '', `${basePath}?sala=${room.code}${keep}`);
    onRoomChange();
    return room;
  }

  function closeRoom() {
    if (window.Mesa) Mesa.desconecta();
    if (S.room) S.room.close();
    S.room = null;
    S.state = null;
    S.joining = null;
    S.claim = null;
    S.peopleOpen = false;
  }

  function goHome(code, error) {
    closeRoom();
    S.homeMode = code ? 'join' : 'create';
    S.drafts.code = code || '';
    S.homeError = error || '';
    history.replaceState(null, '', basePath);
    render();
  }

  function onRoomChange() {
    const room = S.room;
    if (!room || S.creating) return;
    const cur = room.current;
    if (!cur.player && S.joining) {
      // Entrando pelo código: espera achar a sala.
      if (cur.found === 'found') {
        const { name } = S.joining;
        S.joining = null;
        try {
          room.join(name);
          return;
        } catch (e) {
          if (e.code === 'name_taken' && e.player) S.claim = e.player;
          else return goHome(room.code, e.message);
        }
      } else if (cur.found === 'missing') {
        return goHome(room.code, 'Sala não encontrada. Confira o código.');
      }
    } else if (!cur.player && cur.removed) {
      return goHome('', cur.removed === 'kicked' ? 'A mesa votou para tirar você desta sala.' : 'Você saiu desta sala em outro aparelho.');
    } else if (!cur.player && !S.claim && cur.found === 'found') {
      // Voltei para uma sala da qual saí (ou me tiraram): entra de novo pelo início.
      return goHome(room.code, room.playerId ? 'Você não está mais nessa sala. Entre de novo.' : '');
    } else if (!cur.player && !S.claim && cur.found === 'missing') {
      return goHome('', 'Essa sala não existe mais. Crie uma nova.');
    }
    S.state = cur.player && cur.state ? { ...SemEcoGame.viewFor(cur.state, cur.me, cur.roster, (id) => room.isOnline(id)), code: room.code } : null;
    render();
  }

  function createRoom(name, mode, code = Salas.newCode()) {
    const room = openRoom(code);
    S.creating = true; // criar = dois eventos (sala + entrar); não reage ao primeiro sozinho
    try {
      room.create(name, { mode });
    } finally {
      S.creating = false;
    }
    onRoomChange();
  }

  function joinRoom(code, name) {
    openRoom(code, { name });
  }

  // Sala em que este celular jogou por último (para o botão "Voltar para a sala").
  function lastRoom() {
    const r = Salas.recentRooms(GAME.id)[0];
    return r && r.playerId && Date.now() - r.at < RESUME_MS ? r : null;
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
    const givers = st.players.filter((p) => p.required);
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
        else if (p.away) tag = 'ausente';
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
      return `<button class="note${c.canceled ? ' dead' : ''}" style="${style}" data-action="toggle" data-id="${h(c.id)}" data-canceled="${c.canceled}" aria-pressed="${c.canceled}" aria-label="${aria}. Tocar para ${c.canceled ? 'restaurar' : 'anular'}">${inner}</button>`;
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
              ? `<button class="pw${c.canceled ? ' cut' : ''}" data-action="toggle" data-id="${h(c.id)}" data-canceled="${c.canceled}" aria-pressed="${c.canceled}" aria-label="${h(c.text)}. Tocar para ${c.canceled ? 'trazer de volta' : 'cortar'}">${txt}</button>`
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

  function resumeView() {
    const r = lastRoom();
    if (!r) return '';
    return `
      <div class="panel resume">
        <p>Você estava na sala <b>${h(r.code)}</b>${r.name ? ` como <b>${h(r.name)}</b>` : ''}.</p>
        <button class="btn btn-go btn-wide" type="button" data-action="resume" data-code="${h(r.code)}">Voltar para a sala</button>
      </div>`;
  }

  function claimView() {
    const p = S.claim;
    return `
      <section class="stage hero-claim">
        <h2>Já tem ${h(p.name)} nessa sala</h2>
        <p class="lead">É você em outro celular (ou abriu o site de novo)? Dá para continuar de onde parou.</p>
        <div class="split">
          <button class="btn btn-go btn-wide" data-action="claim">Sou eu, continuar como ${h(p.name)}</button>
          <div class="or">ou</div>
          <button class="btn btn-paper btn-wide" data-action="claimCancel">Não sou eu, usar outro nome</button>
        </div>
      </section>`;
  }

  function homeView() {
    const d = S.drafts;
    const join = S.homeMode === 'join';
    return `
      <header class="hero">
        <h1 class="logo">Sem eco</h1>
        <div class="echoes" aria-hidden="true"><span>eco</span><span>eco</span><span>eco</span></div>
        <p class="tagline">Todo mundo escreve <b>uma palavra</b> de dica. Se duas forem iguais, as duas somem. Uma pessoa tenta adivinhar.</p>
      </header>
      ${resumeView()}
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
      </details>
      <a class="igoteca-link" href="https://igorcruzf.github.io/">Mais jogos na <b>Igoteca</b></a>`;
  }

  function lobbyView(st) {
    const isHost = st.me === st.hostId;
    const host = byId(st, st.hostId);
    const present = st.players.filter((p) => !p.away).length;
    const missing = Math.max(0, st.minPlayers - present);
    return `
      <section class="stage">
        <h2>Chame a galera</h2>
        <p class="lead">Quem for jogar entra pelo link ou digita o código no site. Se alguém fechar o app, é só abrir de novo: volta para a mesma sala.</p>
        <div class="code-tiles" aria-label="Código da sala ${st.code.split('').join(' ')}">${st.code.split('').map((c) => `<span>${c}</span>`).join('')}</div>
        <div class="block convite"><button class="btn btn-line" data-action="share">Convidar</button>${trocaBtn('btn btn-line')}</div>
        <div class="block">
          <p class="section-title">Como vão jogar</p>
          ${isHost ? modePicker(st.mode, 'setMode') : `<p class="mode-line"><b>${MODES[st.mode].name}.</b> ${MODES[st.mode].desc}</p>`}
        </div>
        <div class="block">
          <p class="section-title">${st.players.length} ${st.players.length === 1 ? 'pessoa na sala' : 'pessoas na sala'}</p>
          <ul class="people">${st.players
            .map((p) => `<li class="${p.online && !p.away ? '' : 'off'}"><span class="dot" style="--c:${p.color}">${initial(p.name)}</span>${h(p.name)}<span class="meta">${[p.id === st.me ? 'você' : '', p.id === st.hostId ? 'organiza' : '', p.away ? 'ausente' : p.online ? '' : 'sem conexão'].filter(Boolean).join(', ')}</span></li>`)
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
      const waitingFor = givers.filter((p) => !p.submitted && p.required);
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
          ${canOverride ? `<button class="link" data-action="override" data-outcome="${o === 'correct' ? 'wrong' : 'correct'}">${o === 'correct' ? (st.autoOutcome === 'correct' ? 'Contar como erro' : 'Voltar para erro') : 'Foi quase igual, contar como acerto'}</button>` : ''}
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
        <div class="block troca">${trocaBtn('btn btn-line')}</div>
      </section>
      ${dock(isHost ? `<button class="btn btn-go btn-wide" data-action="restart">Jogar de novo</button>` : waiting(`Esperando ${firstName(host)} começar outra`))}`;
  }

  function gameView(st) {
    const inGame = !['lobby'].includes(st.phase);
    const isHost = st.me === st.hostId;
    const g = byId(st, st.guesserId);
    // Quem adivinha sumiu: quem organiza pode pular; se já está ausente, qualquer um pode.
    const showSkip = g && g.id !== st.me && !g.online && (isHost || g.away) && ['pick', 'clues', 'review', 'guess'].includes(st.phase);
    const offline = S.room && S.room.status !== 'online';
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
        ${offline ? '<span class="conn">Reconectando…</span>' : ''}
        <span class="top-actions">
          <button class="leave" data-action="people" aria-expanded="${S.peopleOpen}">Pessoas</button>
          <button class="leave" data-action="leave">Sair</button>
        </span>
      </header>
      ${S.room && S.room.current.outdated ? '<div class="banner"><span>Este celular está com outra versão do jogo.</span> <button class="link" data-action="reload">Recarregar</button></div>' : ''}
      ${kickBanners(st)}
      ${inGame ? pipsView(st) : ''}
      ${inGame && st.phase !== 'end' ? rosterView(st) : ''}
      ${showSkip ? `<div class="banner">${firstName(g)} ${g.away ? 'saiu do jogo' : 'está sem conexão'}. <button class="link" data-action="skipTurn">Pular a vez</button></div>` : ''}
      ${body}
      ${S.peopleOpen ? peopleSheet(st) : ''}`;
  }

  // ---------- tirar alguém da mesa (votação) ----------

  /** Votação em andamento em que eu ainda não votei: aviso para a mesa decidir junto. */
  function kickBanners(st) {
    if (!S.room) return '';
    return st.players
      .filter((p) => p.id !== st.me)
      .map((p) => ({ p, k: S.room.kickStatus(p.id) }))
      .filter(({ k }) => k.votes > 0 && !k.mine)
      .map(({ p, k }) => `<div class="banner"><span>Votação para tirar <b>${h(p.name)}</b> da mesa: ${k.votes} de ${k.needed}.</span> <button class="link" data-action="kick" data-id="${h(p.id)}" data-vote="true">Votar também</button></div>`)
      .join('');
  }

  function peopleSheet(st) {
    const others = st.players.filter((p) => p.id !== st.me);
    const fresh = S.peopleFresh;
    S.peopleFresh = false;
    return `
      <div class="sheet-bg" data-action="peopleClose"></div>
      <section class="sheet${fresh ? ' fresh' : ''}" role="dialog" aria-label="Pessoas na mesa">
        <h3>Pessoas na mesa</h3>
        <p class="sheet-lead">Alguém foi embora ou o celular sumiu? A mesa vota: a pessoa sai com os votos de metade da mesa (pelo menos 2).</p>
        <ul class="kick-list">
          ${others.length ? others.map((p) => {
            const k = S.room.kickStatus(p.id);
            const status = [p.id === st.hostId ? 'organiza' : '', p.away ? 'ausente' : p.online ? '' : 'sem conexão'].filter(Boolean).join(', ');
            return `
              <li>
                <span class="dot" style="--c:${p.color}">${initial(p.name)}</span>
                <span class="kick-name">${h(p.name)}${status ? `<small>${status}</small>` : ''}${k.votes ? `<small>${k.votes} de ${k.needed} votos para sair</small>` : ''}</span>
                <button class="kick-btn${k.mine ? ' on' : ''}" data-action="kick" data-id="${h(p.id)}" data-vote="${!k.mine}">${k.mine ? 'Desfazer voto' : 'Votar para tirar'}</button>${passaBtn(p.id)}
              </li>`;
          }).join('') : '<li class="kick-empty">Só você por aqui.</li>'}
        </ul>
        <button class="btn btn-line" data-action="peopleClose">Fechar</button>
      </section>`;
  }

  // ---------- render ----------

  function render() {
    const st = S.state;
    const active = document.activeElement;
    const focusKey = active && active.dataset ? active.dataset.draft : null;
    const sel = focusKey ? [active.selectionStart, active.selectionEnd] : null;

    let key;
    let html;
    if (!S.room) {
      key = 'home';
      html = homeView();
    } else if (S.claim) {
      key = 'claim';
      html = claimView();
    } else if (!st) {
      key = 'loading';
      html = `<div class="loading"><p>${S.room.found === 'searching' ? 'Procurando a sala' : 'Entrando na sala'}<span class="dots" aria-hidden="true"></span></p><button class="btn btn-line" data-action="cancelSearch">Cancelar</button></div>`;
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
      try {
        if (S.homeMode === 'join') {
          const code = Salas.normalizeCode(S.drafts.code || '');
          if (code.length !== 4) throw new Error('O código tem 4 letras.');
          joinRoom(code, name);
        } else {
          createRoom(name, S.createMode);
        }
        S.homeError = '';
      } catch (err) {
        closeRoom();
        S.homeError = err.message;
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
        if (window.Mesa && Mesa.convite()) return;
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
      case 'leave': {
        if (!(await ask('Sair desta sala? Os outros continuam jogando.', 'Sim', { anyPhase: true }))) return;
        const room = S.room;
        S.room = null; // a saída é minha: não tratar como "saí em outro aparelho"
        try { room.leave(); } catch { /* já tinha saído */ }
        room.close();
        goHome();
        break;
      }
      case 'people':
        S.peopleOpen = !S.peopleOpen;
        S.peopleFresh = S.peopleOpen; // anima só ao abrir (a tela redesenha a cada novidade da sala)
        render();
        break;
      case 'peopleClose':
        S.peopleOpen = false;
        render();
        break;
      case 'kick': {
        const p = byId(st, el.dataset.id);
        if (!p) return;
        const yes = el.dataset.vote === 'true';
        if (yes && !(await ask(`Votar para tirar ${p.name} da mesa?`, 'Sim', { anyPhase: true }))) return;
        try {
          if (S.room.voteKick(p.id, yes)) toast(`${p.name} saiu da mesa.`);
        } catch (err) {
          toast(err.message);
        }
        break;
      }
      case 'cancelSearch':
        goHome(S.room ? S.room.code : '');
        break;
      case 'reload':
        location.reload();
        break;
      case 'resume':
        openRoom(el.dataset.code);
        break;
      case 'claim':
        try {
          S.room.claim(S.claim.id);
          S.claim = null;
          onRoomChange();
        } catch (err) {
          goHome(S.room.code, err.message);
        }
        break;
      case 'claimCancel':
        goHome(S.room.code, 'Escolha outro nome para entrar.');
        break;
      case 'skipTurn':
        act('skipTurn', { round: st.round });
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
        act('toggle', { id: el.dataset.id, canceled: el.dataset.canceled !== 'true' });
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
        if (o === 'skip' && st.aliveCount > 0 && !(await ask('Passar esta carta? Vocês perdem só ela.'))) return;
        act('judge', { outcome: o });
        break;
      }
      case 'pass':
        if (st.clues.some((c) => !c.canceled) && !(await ask('Passar esta carta? Vocês perdem só ela.'))) return;
        act('pass');
        break;
      case 'override':
        act('override', { outcome: el.dataset.outcome });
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
    if (!S.state || wakeLock || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { /* sem permissão: tudo bem */ }
  }
  document.addEventListener('visibilitychange', keepAwake);
  document.addEventListener('pointerdown', keepAwake);

  // ---------- início ----------

  // Abriu pelo link da sala (ou recarregou): se este celular já está nela, volta direto.
  const urlCode = Salas.normalizeCode(params.get('sala') || '');
  if (urlCode && Salas.recentRooms(GAME.id).some((r) => r.code === urlCode && r.playerId)) openRoom(urlCode);
  // Senão, a turma pode ter vindo de outro jogo da Igoteca: entra direto na sala nova (mesa.js).
  else if (!window.Mesa || !Mesa.recebe(GAME.id, {
    cria: (nome, code) => createRoom(nome, S.createMode, code),
    entra: (nome, code) => openRoom(code, { name: nome }),
    erro: goHome,
  })) render();
})();
