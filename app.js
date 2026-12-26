// Sem eco — interface. Renderiza a visão de cada jogador a partir da sala compartilhada.
// A sala, os toques, o redesenho e as telas iguais em todos os jogos vêm da Igoteca (/base.js).
(() => {
  'use strict';

  const ROUND_PHASES = ['pick', 'clues', 'review', 'guess'];

  const { S, $app, h, plural, list, ask, toast, act, render, isHost, trocaBtn, resumeBox, homeForm, avatarBox, faceOf, start } = Base.game({
    game: SemEcoGame.definition(SEMECO_WORDS),
    title: 'Sem eco',
    live: [...ROUND_PHASES, 'result'],
    avatar: true,
    view: (cur, online) => SemEcoGame.viewFor(cur.state, cur.me, cur.roster, online),
    own: () => ({ turn: '', pickSel: null, seenDead: new Set() }),
    options: () => ({ mode: S.createMode }),
    end: { ask: 'Encerrar a partida agora? Carta pela metade não conta.' },
    key: (st) => `${st.phase}:${st.round}:${st.guesserId}:${st.myClues ? 'sent' : ''}`,
    home: homeView,
    rules,
    screen: gameView,
    notice: noticeView,
    needsMe,
    before: newCard,
    after: afterRender,
    clean: oneWord,
    submit,
    action: (a, el, st) => (actions[a] ? actions[a](el, st) : act(a)),
  });
  S.createMode = localStorage.getItem('sem-eco:mode') === 'online' ? 'online' : 'mesa';

  // ---------- util ----------

  function hashRot(id) {
    let x = 0;
    for (const ch of String(id)) x = (x * 31 + ch.charCodeAt(0)) | 0;
    return ((Math.abs(x) % 70) / 10 - 3.5).toFixed(1) + 'deg';
  }

  const byId = (st, id) => st.players.find((p) => p.id === id);
  const meP = (st) => byId(st, st.me);
  const firstName = (p) => h(p ? p.name : 'Alguém');
  const guesserOf = (st) => byId(st, st.guesserId);
  /** Quem ainda falta, em uma linha: até três nomes; com mais gente, quantas pessoas (as bolinhas dizem quem são). */
  const whoIsMissing = (people) => (people.length > 3 ? `${people.length} pessoas` : list(people.map(firstName)));

  function needsMe(st) {
    const g = st.me === st.guesserId;
    if (st.phase === 'pick') return g;
    if (st.phase === 'clues') return !g && !st.myClues;
    if (st.phase === 'review') return !g;
    if (st.phase === 'guess') return g || st.mode === 'mesa'; // na mesa, é a hora de comparar os celulares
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

  function pips(st) {
    const list = [];
    for (const e of st.history) {
      list.push(e.outcome);
      if (e.burned === true) list.push('burned');
      if (e.burned === 'success') {
        const i = list.lastIndexOf('correct');
        if (i >= 0) list[i] = 'burned';
        list.push('burned');
      }
    }
    if (st.phase !== 'end') list.push('now');
    while (list.length < st.total) list.push('');
    return `<ol class="pips" aria-label="${plural(st.success, 'acerto', 'acertos')} de ${st.total} cartas">${list.slice(0, st.total).map((c) => `<li class="pip ${c}"></li>`).join('')}</ol>`;
  }

  function progressView(st) {
    const left = st.deckLeft + 1;
    return `
      <div class="progress">
        <span><b>${st.success}</b> ${st.success === 1 ? 'acerto' : 'acertos'}</span>
        ${pips(st)}
        <span>${left === 1 ? 'resta' : 'restam'} <b>${left}</b></span>
      </div>`;
  }

  // Quem precisa dar dica nesta rodada e quem ainda não escreveu.
  function giversOf(st) {
    const all = st.players.filter((p) => p.required);
    const missing = all.filter((p) => !p.submitted);
    return { total: all.length, done: all.length - missing.length, missing };
  }

  const ONE_LINE = 12; // bolinhas que cabem numa linha

  // Cada pessoa é uma bolinha com o rosto do avatar, a mesa inteira numa linha. Se não couber, aparecem primeiro quem adivinha,
  // você e quem ainda não escreveu, e o resto vira um número. A lista completa está na aba "Mesa".
  function rosterView(st) {
    const clues = st.phase === 'clues';
    const g = giversOf(st);
    let shown = st.players;
    if (shown.length > ONE_LINE) {
      const place = (p) => (p.id === st.guesserId ? 0 : p.id === st.me ? 1 : clues && p.required && !p.submitted ? 2 : 3);
      shown = [...shown].sort((a, b) => place(a) - place(b)).slice(0, ONE_LINE - 1);
    }
    const hidden = st.players.length - shown.length;
    const people = shown.map((p) => {
      const guesser = p.id === st.guesserId;
      const done = clues && p.submitted;
      const waits = clues && p.required && !done;
      const doing = guesser ? ', adivinha' : p.away ? ', ausente' : done ? ', já escreveu' : waits ? ', escrevendo' : '';
      const label = h(`${p.name}${p.id === st.me ? ' (você)' : ''}${doing}`);
      const cls = ['mini', guesser && 'guesser', !p.online && 'off', waits && 'pending', p.id === st.me && 'me'].filter(Boolean).join(' ');
      return `<li class="${cls}" title="${label}" aria-label="${label}"><span class="dot" style="--c:${p.color}">${faceOf(p)}${done ? '<i class="tick">✓</i>' : ''}</span></li>`;
    });
    const count = clues ? `. ${g.done} de ${g.total} já ${g.done === 1 ? 'escreveu' : 'escreveram'}` : '';
    return `
      <div class="roster">
        <ul aria-label="Jogadores">${people.join('')}${hidden ? `<li class="more" aria-label="e mais ${plural(hidden, 'pessoa', 'pessoas')}">+${hidden}</li>` : ''}</ul>
        <p><b>${st.me === st.guesserId ? 'Você' : firstName(guesserOf(st))}</b> adivinha${count}</p>
      </div>`;
  }

  /** Uma tela da partida: o que se lê, a peça e os botões. */
  const play = (st, { title, lead, piece, buttons }) => `
    <section class="painel">
      ${progressView(st)}
      ${rosterView(st)}
      <h2>${title}</h2>
      <p class="lead">${lead}</p>
    </section>
    <section class="palco">${piece}</section>
    <footer class="dock">${buttons}</footer>`;

  const waiting = (txt) => `<div class="waiting-text"><span>${txt}<span class="dots" aria-hidden="true"></span></span></div>`;

  function cardView(words, picked) {
    return `<div class="card ${picked ? 'has-pick' : ''}"><ol>${words
      .map((w, i) => `<li class="${picked === i + 1 ? 'picked' : ''}"><span class="n">${i + 1}</span><span class="w">${h(w)}</span></li>`)
      .join('')}</ol></div>`;
  }

  const REASONS = { repetida: 'repetida', secreta: 'é a palavra', manual: 'anulada', vazia: 'vazia' };

  /** O rabisco de uma dica cortada. A animação só passa na primeira vez que ela aparece cortada. */
  function scribble(c) {
    if (!c.canceled) {
      S.seenDead.delete(c.id);
      return '';
    }
    const fresh = !S.seenDead.has(c.id);
    S.seenDead.add(c.id);
    return `<svg class="scribble${fresh ? ' draw' : ''}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M6 30 L94 14 M4 52 L96 30 M8 74 L92 50 M10 92 L88 72" /></svg>`;
  }

  /** Um post-it. `text` e `by` (quem escreveu) já vêm escapados. */
  function note(text, by, { color = '#DADDF5', tilt, cls = '', more = '', tag = 'div', attrs = '' }) {
    const len = Math.max(4, text.replace(/&#?\w+;/g, '.').length);
    return `<${tag} class="note ${cls}" style="--c:${color};--r:${hashRot(tilt)};--len:${len}" ${attrs}><span class="txt">${text}</span>${more}${by ? `<span class="by">${by}</span>` : ''}</${tag}>`;
  }

  /** Post-its em grade: aparecem todos de uma vez, do tamanho que couber no palco. */
  function grid(notes) {
    const cols = notes.length === 1 ? 1 : notes.length <= 4 ? 2 : notes.length <= 9 ? 3 : 4;
    return `<div class="notes${cols === 4 ? ' many' : ''}${notes.length > 16 ? ' crowd' : ''}" style="--cols:${cols};--rows:${Math.ceil(notes.length / cols)}">${notes.join('')}</div>`;
  }

  function clueNote(c, st, toggle) {
    const p = byId(st, c.pid);
    const by = h(c.author || (p && p.name));
    if (c.canceled && c.text == null) return note('anulada', by, { tilt: c.id, cls: 'hidden-note' });
    const why = c.canceled ? `<span class="why">${REASONS[c.reason] || 'anulada'}</span>` : '';
    const look = { color: p ? p.color : '#FFD84D', tilt: c.id, cls: c.canceled ? 'dead' : '', more: scribble(c) + why };
    const aria = `${h(c.text)}, de ${by}${c.canceled ? ', anulada' : ''}`;
    if (!toggle) return note(h(c.text), by, { ...look, attrs: `aria-label="${aria}"` });
    return note(h(c.text), by, {
      ...look,
      tag: 'button',
      attrs: `data-action="toggle" data-id="${h(c.id)}" data-canceled="${c.canceled}" aria-pressed="${c.canceled}" aria-label="${aria}. Tocar para ${c.canceled ? 'restaurar' : 'anular'}"`,
    });
  }

  /** As dicas. Com muitas, a lista rola: as que valem vêm antes das cortadas, menos quando dá para tocar nelas. */
  function cluesGrid(st, toggle) {
    if (!st.clues || !st.clues.length) return '<p class="hint">Ninguém mandou dica nesta rodada.</p>';
    const clues = !toggle && st.clues.length > ONE_LINE ? [...st.clues].sort((a, b) => a.canceled - b.canceled) : st.clues;
    return grid(clues.map((c) => clueNote(c, st, toggle)));
  }
  /** As dicas viradas para baixo. Com muita gente, uma só, com a conta. */
  const blanks = (n) => n > ONE_LINE ? grid([note('?', `${n} dicas`, { tilt: 'r0', cls: 'blank done mystery' })]) : grid(Array.from({ length: n }, (_, i) => note('?', '', { tilt: `r${i}`, cls: 'blank done mystery' })));

  const MODES = {
    mesa: { name: 'Na mesa', desc: 'Vocês comparam os celulares, e quem repetiu não mostra a dica.' },
    online: { name: 'Tudo online', desc: 'O app corta as repetidas e quem adivinha lê as dicas no próprio celular.' },
  };

  function modePicker(current, action) {
    return `<div class="seg" role="radiogroup" aria-label="Como vão jogar">${Object.entries(MODES)
      .map(([k, m]) => `<button type="button" class="seg-opt" role="radio" aria-checked="${current === k}" data-action="${action}" data-mode="${k}"><b>${m.name}</b><small>${m.desc}</small></button>`)
      .join('')}</div>`;
  }

  // Quem adivinha sumiu: quem organiza pode pular a vez; se já está ausente, qualquer um pode.
  function skipView(st, cls) {
    const g = guesserOf(st);
    if (!ROUND_PHASES.includes(st.phase) || !g || g.id === st.me || g.online || !(isHost(st) || g.away)) return '';
    return `<div class="${cls}"><span>${h(g.name)} ${g.away ? 'saiu do jogo' : 'está sem conexão'}.</span> <button class="link" data-action="skipTurn">Pular a vez</button></div>`;
  }

  // Com a placa na tela inteira, o aviso vai na barra dela.
  function noticeView(st) {
    return showsPlaca(st) ? '' : skipView(st, 'banner');
  }

  // ---------- placa: o celular vira na horizontal e mostra a dica grande para a mesa ----------

  // Ela abre quando todo mundo escreveu e fica até sair o resultado. Comparar, não mostrar e chamar quem adivinha é
  // com a mesa: ninguém confirma nada. Tocar na dica só a esconde (quem escreveu duas pode ter anulado uma).
  const showsPlaca = (st) => st.mode === 'mesa' && st.me !== st.guesserId && st.phase === 'guess';

  function placaView(st) {
    const me = meP(st);
    const name = firstName(guesserOf(st));
    const mine = (st.clues || []).filter((c) => c.pid === st.me);
    const words = mine.map((c) => {
      const inside = c.canceled
        ? '<span class="pw-tag">Anulada<small>Toque para trazer de volta</small></span>'
        : `<span class="pw-txt" data-fit>${h(c.text)}</span>`;
      return `<button class="pw${c.canceled ? ' gone' : ''}" data-action="toggle" data-id="${h(c.id)}" data-canceled="${c.canceled}" aria-pressed="${c.canceled}" aria-label="${h(c.text)}${c.canceled ? ', anulada' : ''}. Tocar para ${c.canceled ? 'trazer de volta' : 'esconder'}">${inside}</button>`;
    });
    const first = `Comparem as dicas sem ${name} ver.`;
    const help = !mine.length ? `${first} Depois, quem não anulou mostra.`
      : mine.length > 1 ? `${first} <b>Anulou uma? Toque nela para esconder.</b> Depois, mostre o que sobrou.`
      : `${first} <b>Anulou? Não mostre a sua</b>, ou toque nela para esconder.`;
    return `
      <div class="placa-wrap" style="--c:${me.color}">
        <div class="placa">
          <div class="placa-top"><span class="dot">${faceOf(me)}</span>${h(me.name)}<span class="placa-for">dica para ${name}</span></div>
          <div class="placa-words n${Math.max(1, mine.length)}">${words.join('') || '<div class="pw gone"><span class="pw-tag">Você ficou sem dica nesta rodada</span></div>'}</div>
          <div class="placa-bar"><p class="placa-help">${help}</p>${skipView(st, 'placa-skip')}</div>
        </div>
      </div>`;
  }

  // ---------- telas ----------

  /** As regras: na tela inicial e na aba "Mesa", no meio da partida, onde todo mundo já entrou na sala. */
  function rules(home) {
    return `
      <ol class="steps">
        ${home ? '<li>Cada pessoa abre o site no próprio celular e entra na mesma sala. Precisa de 3 ou mais.</li>' : ''}
        <li>Na sua vez, você escolhe um número de 1 a 5 sem ver a carta. Os outros veem as palavras e qual você escolheu.</li>
        <li>Cada um escreve uma dica de uma palavra só, em segredo. Com 3 pessoas, cada um escreve duas.</li>
        <li>Quando todo mundo escreveu, a dica de cada um abre grande na tela. Virem os celulares de lado e comparem, sem quem adivinha ver.</li>
        <li>Dicas iguais ou da mesma família (“pão” e “pãozinho”) se anulam, e quem anulou não mostra a sua. Se vocês escolheram “Tudo online”, o app corta as iguais, e vocês conferem o resto.</li>
        <li>Quem adivinha olha só as dicas que sobraram e dá um palpite. Errar custa duas cartas; passar custa uma.</li>
        <li>São 13 cartas. O placar final é quantas vocês acertaram juntos.</li>
      </ol>`;
  }

  function homeView() {
    return `
      <header class="hero">
        <h1 class="logo">Sem eco</h1>
        <div class="echoes" aria-hidden="true"><span>eco</span><span>eco</span><span>eco</span></div>
        <p class="tagline">Todo mundo escreve <b>uma palavra</b> de dica. Se duas forem iguais, as duas somem. Uma pessoa tenta adivinhar.</p>
      </header>
      ${resumeBox()}
      ${homeForm(`<div class="field"><span>Como vão jogar</span>${modePicker(S.createMode, 'createMode')}</div>`)}
      ${avatarBox()}
      <details class="howto"><summary>Como se joga</summary>${rules(true)}</details>
      <a class="igoteca-link" href="https://igorcruzf.github.io/">Mais jogos na <b>Igoteca</b></a>`;
  }

  function lobbyView(st) {
    const missing = Math.max(0, st.minPlayers - st.players.filter((p) => !p.away).length);
    return `
      <section class="stage">
        <h2>Chame a galera</h2>
        <p class="lead">Quem for jogar entra pelo link ou digita o código no site. Se alguém fechar o app, é só abrir de novo: volta para a mesma sala.</p>
        <div class="code-tiles" aria-label="Código da sala ${st.code.split('').join(' ')}">${st.code.split('').map((c) => `<span>${c}</span>`).join('')}</div>
        <div class="block convite"><button class="btn btn-line" data-action="share">Convidar</button>${trocaBtn('btn btn-line')}</div>
        <div class="block">
          <p class="section-title">Como vão jogar</p>
          ${isHost(st) ? modePicker(st.mode, 'setMode') : `<p class="mode-line"><b>${MODES[st.mode].name}.</b> ${MODES[st.mode].desc}</p>`}
        </div>
        <div class="block">
          <p class="section-title">${plural(st.players.length, 'pessoa', 'pessoas')} na sala</p>
          <ul class="people${st.players.length > ONE_LINE ? ' many-people' : ''}">${st.players
            .map((p) => `<li class="${p.online && !p.away ? '' : 'off'}"><span class="dot" style="--c:${p.color}">${faceOf(p)}</span><span class="who">${h(p.name)}</span><span class="meta">${[p.id === st.me ? 'você' : '', p.id === st.hostId ? 'organiza' : '', p.away ? 'ausente' : p.online ? '' : 'sem conexão'].filter(Boolean).join(', ')}</span></li>`)
            .join('')}</ul>
        </div>
      </section>
      <footer class="dock">${isHost(st)
        ? `<button class="btn btn-go" data-action="start" ${missing ? 'disabled' : ''}>${missing ? `Falta${missing > 1 ? 'm' : ''} ${plural(missing, 'pessoa', 'pessoas')} para começar` : 'Começar partida'}</button>`
        : waiting(`Esperando ${firstName(byId(st, st.hostId))} começar`)}</footer>`;
  }

  function pickView(st) {
    const name = firstName(guesserOf(st));
    if (st.me !== st.guesserId) {
      return play(st, {
        title: `${name} está escolhendo um número`,
        lead: 'Esta é a carta. Nada de ler em voz alta.',
        piece: cardView(st.card, null),
        buttons: waiting(`Esperando ${name}`),
      });
    }
    const sel = S.pickSel;
    return play(st, {
      title: 'Sua vez de adivinhar',
      lead: 'Escolha um número. Você não vê a carta; os outros vão te dar dicas para a palavra desse número.',
      piece: `
        <div class="backs" role="group" aria-label="Escolha um número de 1 a 5">
          ${[1, 2, 3, 4, 5].map((n) => `<button class="back" data-action="sel" data-n="${n}" aria-pressed="${sel === n}"><span>${n}</span></button>`).join('')}
        </div>`,
      buttons: `<button class="btn btn-go" data-action="pick" ${sel ? '' : 'disabled'}>${sel ? `Escolher o número ${sel}` : 'Toque num número'}</button>`,
    });
  }

  function cluesView(st) {
    if (st.me === st.guesserId) {
      const givers = st.players.filter((p) => p.id !== st.guesserId);
      return play(st, {
        title: `Você escolheu o número ${st.number}`,
        lead: 'Os outros estão escrevendo as dicas.',
        piece: grid(givers.map((p) => note(p.submitted ? 'já escreveu' : 'escrevendo', h(p.name), { color: p.color, tilt: p.id, cls: `blank ${p.submitted ? 'done' : ''}` }))),
        buttons: waiting('Aguardando as dicas'),
      });
    }
    const { color } = meP(st);
    const two = st.perPlayer === 2;
    const word = `A palavra é <b>${h(st.secret)}</b>.`;
    if (st.myClues) {
      const { missing } = giversOf(st);
      return play(st, {
        title: two ? 'Dicas enviadas' : 'Dica enviada',
        lead: `${word} Dá para trocar até todo mundo mandar.`,
        piece: cardView(st.card, st.number),
        buttons: `
          <div class="sent">${st.myClues.map((t) => `<span class="slip" style="--c:${color}">${h(t)}</span>`).join('')}<button class="link" data-action="unclue">Trocar</button></div>
          ${waiting(missing.length ? `${missing.length === 1 ? 'Falta' : 'Faltam'} ${whoIsMissing(missing)}` : 'Juntando as dicas')}`,
      });
    }
    return play(st, {
      title: `Dê ${two ? 'duas dicas' : 'uma dica'} para ${firstName(guesserOf(st))}`,
      lead: `${word} ${two ? 'Cada dica é uma palavra só.' : 'Uma palavra só.'} Se alguém escrever igual, as duas somem.`,
      piece: cardView(st.card, st.number),
      buttons: `
        <form class="write${two ? ' two' : ''}" data-form="clue" novalidate>
          ${Array.from({ length: st.perPlayer }, (_, i) => `
            <label><span class="sr">${two ? `Dica ${i + 1}` : 'Sua dica'}</span>
              <input class="slip" style="--c:${color}" data-draft="clue${i}" maxlength="28" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="${i + 1 < st.perPlayer ? 'next' : 'send'}" placeholder="${two ? `dica ${i + 1}` : 'sua dica'}">
            </label>`).join('')}
          <button class="btn btn-go" type="submit">${two ? 'Enviar dicas' : 'Enviar'}</button>
        </form>`,
    });
  }

  function reviewView(st) {
    if (st.me === st.guesserId) {
      return play(st, {
        title: 'Conferindo as dicas',
        lead: 'O grupo está tirando as dicas repetidas antes de te mostrar.',
        piece: blanks(st.clueCount),
        buttons: waiting('Esperando o grupo'),
      });
    }
    return play(st, {
      title: 'Confiram as dicas',
      lead: `A palavra é <b>${h(st.secret)}</b>. Iguais ou da mesma família (“pão” e “pãozinho”) se anulam: toque para anular ou devolver.`,
      piece: cluesGrid(st, true),
      buttons: `<button class="btn btn-go" data-action="show">Mostrar para ${firstName(guesserOf(st))}</button>
        <p class="dock-note">Combinem antes: basta uma pessoa tocar.</p>`,
    });
  }

  const COSTS = 'Errar perde esta carta e mais uma. Passar perde só esta.';

  function guessView(st) {
    const name = firstName(guesserOf(st));
    if (st.me !== st.guesserId) {
      return play(st, {
        title: `${name} está pensando`,
        lead: `A palavra é <b>${h(st.secret)}</b>. Silêncio e cara de paisagem.`,
        piece: cluesGrid(st),
        buttons: waiting(`Esperando o palpite de ${name}`),
      });
    }
    if (st.mode === 'mesa') {
      return play(st, {
        title: 'Todo mundo escreveu',
        lead: `Não olhe ainda. Quando te mostrarem as dicas, fale um palpite em voz alta e marque aqui. ${COSTS}`,
        piece: blanks(st.clueCount),
        buttons: `
          <div class="dock-row"><button class="btn btn-paper" data-action="judge" data-outcome="wrong">Errei</button><button class="btn btn-go" data-action="judge" data-outcome="correct">Acertei</button></div>
          <button class="btn btn-line" data-action="judge" data-outcome="skip">Passar sem chutar</button>`,
      });
    }
    if (st.clues.every((c) => c.canceled)) {
      return play(st, {
        title: 'Todas as dicas se anularam',
        lead: 'Sem dicas, só resta passar esta carta.',
        piece: cluesGrid(st),
        buttons: '<button class="btn btn-go" data-action="pass">Passar a carta</button>',
      });
    }
    return play(st, {
      title: 'Qual é a palavra?',
      lead: `Você tem um palpite só. ${COSTS}`,
      piece: cluesGrid(st),
      buttons: `
        <form class="guess" data-form="guess" novalidate>
          <label class="sr" for="guessIn">Seu palpite</label>
          <input id="guessIn" class="guess-input" data-draft="guess" maxlength="28" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="send" placeholder="seu palpite">
          <button class="btn btn-line" type="button" data-action="pass">Passar</button>
          <button class="btn btn-go" type="submit">Chutar</button>
        </form>`,
    });
  }

  function resultView(st) {
    const name = firstName(guesserOf(st));
    const mine = st.me === st.guesserId;
    const o = st.outcome;
    const cost = o === 'correct' ? 'Mais um acerto para o grupo.'
      : o === 'skip' ? 'Perdem só esta carta.'
      : st.deckLeft > 0 ? 'Perdem esta carta e a próxima do monte.'
      : st.success > 0 ? 'Era a última carta: perdem um acerto.' : 'Perdem esta carta.';
    const said = st.spoken ? `${mine ? 'Você falou' : `${name} falou`} o palpite em voz alta.`
      : st.guess == null ? `${mine ? 'Você' : name} passou.`
      : `${mine ? 'Você' : name} chutou <q>${h(st.guess)}</q>`;
    const canOverride = !mine && st.autoOutcome !== 'skip' && !st.spoken;
    const last = st.deckLeft === 0 || (o === 'wrong' && st.deckLeft === 1);
    return `
      <section class="painel verdict ${o}">
        ${progressView(st)}
        <p class="label">${{ correct: 'Acertou!', wrong: 'Errou', skip: 'Passou' }[o]}</p>
        <h2 class="big">${h(st.secret)}</h2>
        <p class="said">${said}</p>
        <p class="cost">${cost}</p>
      </section>
      <section class="palco result">${cluesGrid(st)}${cardView(st.card, st.number)}</section>
      <footer class="dock">
        ${canOverride ? `<button class="link" data-action="override" data-outcome="${o === 'correct' ? 'wrong' : 'correct'}">${o === 'correct' ? (st.autoOutcome === 'correct' ? 'Contar como erro' : 'Voltar para erro') : 'Foi quase igual, contar como acerto'}</button>` : ''}
        <button class="btn btn-go" data-action="next">${last ? 'Ver placar final' : 'Próxima carta'}</button>
      </footer>`;
  }

  function endView(st) {
    const OL = { correct: 'acertou', wrong: 'errou', skip: 'passou' };
    return `
      <section class="stage final">
        <p class="score">${st.success}<small>/${st.total}</small></p>
        <h2>${st.early ? 'Partida encerrada' : scoreTier(st.success, st.total)}</h2>
        ${pips(st)}
        <ol class="history">${st.history
          .map((e) => `<li><span class="hw">${h(e.word)}</span><span class="hm">${h(e.guesser)}${e.guess ? `: “${h(e.guess)}”` : ''}${e.burned ? ' (levou mais uma carta)' : ''}</span><span class="ho ${e.outcome}">${OL[e.outcome]}</span></li>`)
          .join('')}</ol>
        <div class="block troca">${trocaBtn('btn btn-line')}</div>
      </section>
      <footer class="dock">${isHost(st) ? '<button class="btn btn-go" data-action="restart">Jogar de novo</button>' : waiting(`Esperando ${firstName(byId(st, st.hostId))} começar outra`)}</footer>`;
  }

  function gameView(st) {
    if (showsPlaca(st)) return placaView(st);
    return { lobby: lobbyView, pick: pickView, clues: cluesView, review: reviewView, guess: guessView, result: resultView, end: endView }[st.phase](st);
  }

  // ---------- redesenho ----------

  /** Carta nova: some o que era da carta de antes. O fim também limpa: a partida seguinte pode começar igual a esta. */
  function newCard(st) {
    const turn = st.phase === 'end' ? 'end' : `${st.round}:${st.guesserId}:${st.history.length}`;
    if (turn === S.turn) return;
    S.turn = turn;
    S.pickSel = null;
    S.seenDead.clear();
    for (const k of ['clue0', 'clue1', 'guess']) delete S.drafts[k];
  }

  function afterRender(st, { changed }) {
    document.documentElement.classList.toggle('has-placa', showsPlaca(st));
    if (changed && matchMedia('(pointer: fine)').matches && !$app.contains(document.activeElement)) {
      const first = $app.querySelector('form[data-form="clue"] input, #guessIn');
      if (first) first.focus({ preventScroll: true });
    }
  }

  // ---------- toques e campos ----------

  // Uma palavra: tira o espaço enquanto a pessoa digita.
  function oneWord(k, v) {
    if (!k.startsWith('clue') && k !== 'guess') return v;
    const word = v.replace(/\s+/g, '');
    if (word !== v) toast('Uma palavra só, sem espaço.');
    return word;
  }

  function submit(form, st) {
    if (form === 'guess') {
      const text = (S.drafts.guess || '').trim();
      if (!text) return toast('Escreva seu palpite.');
      document.activeElement.blur();
      act('guess', { text });
      return;
    }
    const texts = Array.from({ length: st.perPlayer }, (_, i) => (S.drafts[`clue${i}`] || '').trim());
    const empty = texts.findIndex((t) => !t);
    if (empty === 1) return $app.querySelector('[data-draft="clue1"]').focus();
    if (empty === 0) return toast(st.perPlayer === 2 ? 'Escreva as duas dicas.' : 'Escreva sua dica.');
    if (st.perPlayer === 2 && texts[0].toLowerCase() === texts[1].toLowerCase()) return toast('As duas dicas são iguais. Troque uma delas.');
    document.activeElement.blur();
    act('clue', { texts });
  }

  const passes = () => ask('Passar esta carta? Vocês perdem só ela.', 'Passar');

  const actions = {
    createMode(el) {
      S.createMode = el.dataset.mode;
      localStorage.setItem('sem-eco:mode', S.createMode);
      render();
    },
    setMode(el) { act('setMode', { mode: el.dataset.mode }); },
    sel(el) {
      S.pickSel = Number(el.dataset.n);
      render();
    },
    pick() { if (S.pickSel) act('pick', { number: S.pickSel }); },
    unclue(el, st) {
      (st.myClues || []).forEach((t, i) => { S.drafts[`clue${i}`] = t; });
      act('unclue');
    },
    toggle(el) { act('toggle', { id: el.dataset.id, canceled: el.dataset.canceled !== 'true' }); },
    async judge(el) {
      const { outcome } = el.dataset;
      if (outcome === 'skip' && !(await passes())) return;
      act('judge', { outcome });
    },
    async pass(el, st) {
      if (st.clues.some((c) => !c.canceled) && !(await passes())) return;
      act('pass');
    },
    override(el) { act('override', { outcome: el.dataset.outcome }); },
  };

  start();
})();
