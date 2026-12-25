// Sem eco — regras do jogo.
//
// A partida é um log de eventos que todos os celulares têm (biblioteca salas.js). Cada celular
// aplica os mesmos eventos na mesma ordem com estas regras e chega ao mesmo estado: não existe
// mais "quem criou a sala" segurando o jogo. Os sorteios usam ctx.random, que é igual em todos.
//
// Quem está na sala vem de ctx.roster (entrar, sair, ficar ausente e voltar são eventos da
// biblioteca). O jogo não espera a dica de quem está ausente, e essa pessoa perde a vez de adivinhar.
//
// Ninguém dá "pronto": quando todo mundo escreveu, as dicas abrem. Na mesa, quem está em volta dela compara os
// celulares e mostra o que sobrou. Online, as dicas passam pela conferência, e um toque de qualquer um as mostra.
(function (root) {
  'use strict';

  const CARDS_PER_GAME = 13;
  const MIN_PLAYERS = 3;
  const RULES = 4;
  const ROUND_PHASES = ['pick', 'clues', 'review', 'guess'];
  const COLORS = ['#FFD84D', '#7FE3B8', '#FF9CC2', '#8FCBFF', '#FFB36B', '#C7A6FF', '#B6E86A', '#FF8C7A', '#6FE0E8', '#F2C2FF', '#E8D9A0', '#A8F0D8'];

  // Normaliza para comparar dicas: minúsculas, sem acento, só letras/números.
  function norm(text) {
    return String(text || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  }

  // ... e plural simples removido.
  function stem(text) {
    let n = norm(text);
    if (n.length > 4 && (n.endsWith('oes') || n.endsWith('aes'))) n = n.slice(0, -3) + 'ao';
    else if (n.length > 4 && n.endsWith('res')) n = n.slice(0, -2);
    else if (n.length > 3 && n.endsWith('s')) n = n.slice(0, -1);
    return n;
  }

  const cleanClue = (text) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 28);

  class GameError extends Error {}

  const fail = (msg) => {
    throw new GameError(msg);
  };

  /** Fase nova. O `step` sobe junto, e o que foi tocado olhando a fase de antes não vale mais. */
  function go(st, phase) {
    st.phase = phase;
    st.step += 1;
  }

  // ---------- consultas ----------

  const present = (ctx) => ctx.roster.present();
  const isHost = (ctx, pid) => {
    const host = ctx.roster.host();
    return Boolean(host && host.id === pid);
  };
  const secretWord = (st) => (st.card && st.number ? st.card[st.number - 1] : null);

  // Quem precisa dar dica: todo mundo participando, menos quem adivinha.
  function requiredGivers(st, roster) {
    return roster.present().filter((p) => p.id !== st.guesserId);
  }

  // ---------- passos do jogo ----------

  function startGame(st, words, ctx) {
    const again = st.history.length > 0;
    const pool = ctx.shuffle(words);
    st.deck = [];
    for (let i = 0; i < CARDS_PER_GAME; i++) st.deck.push(pool.slice(i * 5, i * 5 + 5));
    st.success = 0;
    st.lost = 0;
    st.round = 0;
    st.history = [];
    st.early = false;
    const people = present(ctx);
    // Com mais gente que cartas, nem todo mundo adivinha numa partida: a seguinte continua de onde a vez parou.
    if (again && people.length > CARDS_PER_GAME) st.guesserId = nextGuesser(st, ctx, false);
    else st.guesserId = people[ctx.randomInt(people.length)].id;
    startRound(st, ctx, true);
  }

  // A vez passa para o próximo, na ordem de chegada, que está participando.
  function nextGuesser(st, ctx, keepCurrent) {
    const people = present(ctx);
    if (!people.length) return st.guesserId;
    const current = ctx.roster.get(st.guesserId);
    if (keepCurrent && current && !current.left && !current.away) return current.id;
    const from = current ? current.order : -1;
    const after = people.find((p) => p.order > from);
    return (after || people[0]).id;
  }

  function startRound(st, ctx, keepCurrent) {
    st.card = st.deck.shift();
    st.round += 1;
    st.number = null;
    st.submissions = {};
    st.clues = [];
    st.guess = null;
    st.spoken = false;
    st.outcome = null;
    st.autoOutcome = null;
    st.guesserId = nextGuesser(st, ctx, keepCurrent);
    // Com 3 pessoas, cada um dá duas dicas. Fixado no começo da rodada.
    st.perPlayer = present(ctx).length === 3 ? 2 : 1;
    go(st, 'pick');
  }

  // A carta da rodada volta para o monte e a vez passa adiante.
  function skipTurn(st, ctx) {
    st.deck.unshift(st.card);
    st.round -= 1;
    startRound(st, ctx, false);
  }

  function checkCluesDone(st, ctx) {
    if (st.phase !== 'clues') return;
    const givers = requiredGivers(st, ctx.roster);
    if (givers.length && givers.every((p) => st.submissions[p.id])) openClues(st, ctx);
  }

  /** Quantas dicas são a mesma palavra que esta (sem acento, maiúscula nem plural). */
  const copies = (list, clue) => list.filter((c) => stem(c.text) === stem(clue.text)).length;

  // Todo mundo escreveu. Na mesa, cada um já fica com a própria dica grande na tela, e o grupo compara e mostra na
  // hora que quiser. Online, o app corta as repetidas, e as dicas passam antes pela conferência.
  function openClues(st, ctx) {
    const secret = stem(secretWord(st));
    const list = [];
    for (const p of ctx.roster.list) {
      (st.submissions[p.id] || []).forEach((text, i) => list.push({ id: `${st.round}-${p.id}-${i}`, pid: p.id, text, canceled: false, reason: null }));
    }
    if (st.mode === 'online') {
      for (const c of list) {
        const s = stem(c.text);
        if (!s) {
          c.canceled = true;
          c.reason = 'vazia';
        } else if (s === secret || (s.length >= 4 && secret.length >= 4 && (s.includes(secret) || secret.includes(s)))) {
          c.canceled = true;
          c.reason = 'secreta';
        } else if (copies(list, c) > 1) {
          c.canceled = true;
          c.reason = 'repetida';
        }
      }
    }
    st.clues = ctx.shuffle(list);
    go(st, st.mode === 'online' ? 'review' : 'guess');
  }

  function finishRound(st, guessText) {
    st.guess = guessText;
    if (guessText === null) st.autoOutcome = 'skip';
    else st.autoOutcome = stem(guessText) === stem(secretWord(st)) ? 'correct' : 'wrong';
    st.outcome = st.autoOutcome;
    go(st, 'result');
  }

  function applyOutcome(st, ctx) {
    const g = ctx.roster.get(st.guesserId);
    const entry = { word: secretWord(st), guess: st.guess, outcome: st.outcome, guesser: g ? g.name : '?', burned: null };
    if (st.outcome === 'correct') {
      st.success += 1;
    } else if (st.outcome === 'skip') {
      st.lost += 1;
    } else {
      st.lost += 1;
      if (st.deck.length > 0) {
        st.deck.shift();
        st.lost += 1;
        entry.burned = true;
      } else if (st.success > 0) {
        st.success -= 1;
        st.lost += 1;
        entry.burned = 'success';
      }
    }
    st.history.push(entry);
  }

  // Alguém saiu ou ficou ausente: o jogo não pode ficar esperando por essa pessoa.
  function onSomeoneGone(st, ctx, pid, left) {
    const inRound = ROUND_PHASES.includes(st.phase);
    if (inRound && pid === st.guesserId) {
      // Saiu de vez: pula. Ausente: só pula sozinho enquanto escolhe o número (ninguém fez nada
      // ainda); nas outras fases quem dá dica continua e o grupo decide se pula.
      if (left || st.phase === 'pick') {
        if (present(ctx).length) skipTurn(st, ctx);
        return;
      }
    }
    if (left) delete st.submissions[pid];
    checkCluesDone(st, ctx);
  }

  // ---------- definição para a biblioteca de salas ----------

  /** Um número que muda quando a lista de palavras muda. */
  function bankPrint(words) {
    let h = 0;
    for (const w of words) for (let i = 0; i < w.length; i++) h = (h * 31 + w.charCodeAt(i)) >>> 0;
    return h % 100000;
  }

  function definition(words) {
    return {
      id: 'sem-eco',
      // suba RULES quando mudar o resultado de algum evento (celulares com versões diferentes
      // divergiriam). Mudar as palavras também muda a versão, sozinho.
      version: RULES * 100000 + bankPrint(words),
      // sem maxPlayers: entra quem quiser

      setup(options) {
        return {
          // 'mesa': cada um mostra o celular e o grupo corta as dicas na mão. 'online': tudo pelo app.
          mode: options && options.mode === 'online' ? 'online' : 'mesa',
          colors: {},
          phase: 'lobby',
          step: 0,
          deck: [],
          card: null,
          number: null,
          guesserId: null,
          submissions: {},
          clues: [],
          guess: null,
          spoken: false,
          outcome: null,
          autoOutcome: null,
          perPlayer: 1,
          success: 0,
          lost: 0,
          round: 0,
          history: [],
          early: false, // encerrada antes de acabarem as cartas
        };
      },

      apply(st, ev, ctx) {
        const pid = ev.by;
        const isGuesser = pid === st.guesserId;
        const d = ev.data || {};
        // Toque de um celular atrasado, ou de duas pessoas ao mesmo tempo, não cai na fase seguinte.
        if (!ev.type.startsWith('$') && d.step !== st.step) fail('Essa fase já passou.');

        switch (ev.type) {
          // ---- quem está na sala (eventos da biblioteca) ----
          case '$join': {
            if (!st.colors[pid]) {
              const used = new Set(Object.values(st.colors));
              st.colors[pid] = COLORS.find((c) => !used.has(c)) || COLORS[Object.keys(st.colors).length % COLORS.length];
            }
            return;
          }
          case '$leave':
            return onSomeoneGone(st, ctx, d.player, true);
          case '$away':
            return onSomeoneGone(st, ctx, d.player, false);
          case '$back':
          case '$rename':
            return;

          // ---- partida ----
          case 'start':
          case 'restart': {
            if (!isHost(ctx, pid)) fail('Quem começa é quem organiza a sala.');
            if (!['lobby', 'end'].includes(st.phase)) fail('A partida já está rolando.');
            if (present(ctx).length < MIN_PLAYERS) fail(`Precisa de pelo menos ${MIN_PLAYERS} pessoas.`);
            if (words.length < CARDS_PER_GAME * 5) fail('Faltam palavras no baralho.');
            return startGame(st, words, ctx);
          }
          case 'setMode': {
            if (!isHost(ctx, pid)) fail('Só quem organiza a sala muda o modo.');
            if (!['lobby', 'end'].includes(st.phase)) fail('Dá para mudar o modo só entre partidas.');
            st.mode = d.mode === 'online' ? 'online' : 'mesa';
            return;
          }
          case 'pick': {
            if (st.phase !== 'pick' || !isGuesser) fail('Não é sua vez de escolher.');
            const n = Number(d.number);
            if (!Number.isInteger(n) || n < 1 || n > 5) fail('Escolha um número de 1 a 5.');
            st.number = n;
            go(st, 'clues');
            return checkCluesDone(st, ctx);
          }
          case 'clue': {
            if (st.phase !== 'clues' || isGuesser) fail('Agora não dá pra mandar dica.');
            const texts = (Array.isArray(d.texts) ? d.texts : []).map(cleanClue);
            if (texts.length !== st.perPlayer || texts.some((t) => !t)) fail('Preencha sua dica.');
            if (texts.some((t) => /\s/.test(t))) fail('Cada dica precisa ser uma palavra só.');
            st.submissions[pid] = texts;
            return checkCluesDone(st, ctx);
          }
          case 'unclue': {
            if (st.phase !== 'clues' || isGuesser) fail('Agora não dá pra editar.');
            delete st.submissions[pid];
            return;
          }
          case 'toggle': {
            // Online, na conferência. Na mesa, enquanto a dica está na tela: quem anulou esconde a sua, se quiser.
            if (st.phase !== (st.mode === 'mesa' ? 'guess' : 'review') || isGuesser) fail('Agora não dá pra mexer nas dicas.');
            const c = st.clues.find((x) => x.id === d.id);
            if (!c) fail('Dica não encontrada.');
            if (st.mode === 'mesa' && c.pid !== pid) fail('Cada um corta a própria dica.');
            if (typeof d.canceled !== 'boolean') fail('Diga se a dica fica ou sai.');
            // Estado desejado, não "inverter": duas pessoas cortando a mesma dica não a trazem de volta.
            if (c.canceled === d.canceled) return;
            c.canceled = d.canceled;
            c.reason = c.canceled ? 'manual' : null;
            return;
          }
          case 'show': {
            // Só no modo online: conferiram juntos, e o toque de uma pessoa basta.
            if (st.phase !== 'review' || isGuesser) fail('Agora não dá pra mostrar as dicas.');
            return go(st, 'guess');
          }
          case 'guess': {
            if (st.phase !== 'guess' || !isGuesser) fail('Não é sua vez de chutar.');
            const text = cleanClue(d.text);
            if (!text) fail('Escreva seu palpite.');
            if (!st.clues.some((c) => !c.canceled)) fail('Sem dicas válidas: só dá pra passar.');
            return finishRound(st, text);
          }
          case 'judge': {
            // Modo mesa: o palpite é falado em voz alta e a pessoa só marca o resultado. Quantas dicas sobraram é com a
            // mesa: quem anulou pode só não mostrar, sem avisar o app.
            if (st.phase !== 'guess' || st.mode !== 'mesa') fail('Agora não dá pra marcar o resultado.');
            if (!isGuesser) fail('Quem marca é quem está adivinhando.');
            const outcome = ['correct', 'wrong', 'skip'].includes(d.outcome) ? d.outcome : null;
            if (!outcome) fail('Resultado inválido.');
            // Ninguém precisou marcar nada: as iguais aparecem riscadas só agora, no resultado.
            for (const c of st.clues) if (copies(st.clues, c) > 1) Object.assign(c, { canceled: true, reason: 'repetida' });
            st.guess = null;
            st.spoken = outcome !== 'skip';
            st.autoOutcome = outcome;
            st.outcome = outcome;
            return go(st, 'result');
          }
          case 'pass': {
            if (st.phase !== 'guess' || !isGuesser) fail('Não é sua vez.');
            return finishRound(st, null);
          }
          case 'override': {
            if (st.phase !== 'result' || st.autoOutcome === 'skip') fail('Nada para corrigir.');
            if (isGuesser) fail('Quem decide são os outros jogadores.');
            if (d.outcome !== 'correct' && d.outcome !== 'wrong') fail('Resultado inválido.');
            st.outcome = d.outcome; // estado desejado: dois toques ao mesmo tempo não se desfazem
            return;
          }
          case 'next': {
            if (st.phase !== 'result') fail('Essa rodada já passou.');
            applyOutcome(st, ctx);
            if (st.deck.length) return startRound(st, ctx, false);
            st.card = null;
            return go(st, 'end');
          }
          case 'skipTurn': {
            if (!ROUND_PHASES.includes(st.phase)) fail('Nada para pular.');
            const g = ctx.roster.get(st.guesserId);
            const gone = !g || g.left || g.away;
            if (!isHost(ctx, pid) && !gone && !isGuesser) fail('Só quem organiza a sala pode pular a vez.');
            return skipTurn(st, ctx);
          }
          case 'finish': {
            // Encerrar antes: a carta em andamento não conta, a menos que o resultado dela já esteja na tela.
            if (!isHost(ctx, pid)) fail('Só quem organiza a sala encerra a partida.');
            const halfway = ROUND_PHASES.includes(st.phase);
            if (st.phase === 'result') applyOutcome(st, ctx);
            else if (!halfway) fail('Não tem partida rolando.');
            st.early = halfway || st.deck.length > 0;
            st.card = null;
            return go(st, 'end');
          }
          default:
            fail('Ação desconhecida.');
        }
      },
    };
  }

  // ---------- visão de cada jogador (o adivinhador nunca vê a palavra na tela) ----------

  function viewFor(st, pid, roster, isOnline) {
    const isGuesser = pid === st.guesserId;
    const ph = st.phase;
    const host = roster.host();
    const required = new Set(requiredGivers(st, roster).map((p) => p.id));
    const view = {
      me: pid,
      hostId: host ? host.id : null,
      phase: ph,
      step: st.step,
      mode: st.mode,
      minPlayers: MIN_PLAYERS,
      total: CARDS_PER_GAME,
      round: st.round,
      deckLeft: st.deck.length,
      success: st.success,
      lost: st.lost,
      guesserId: st.guesserId,
      perPlayer: st.perPlayer,
      players: roster.active().map((p) => ({
        id: p.id,
        name: p.name,
        color: st.colors[p.id] || COLORS[0],
        online: isOnline(p.id),
        away: p.away,
        // precisa dar dica
        required: required.has(p.id),
        submitted: ph === 'clues' ? Boolean(st.submissions[p.id]) : false,
      })),
      history: st.history,
      early: st.early,
    };
    if (ph === 'lobby' || ph === 'end') return view;

    view.card = st.card && (!isGuesser || ph === 'result') ? st.card : null;
    view.number = st.number;
    view.secret = !isGuesser || ph === 'result' ? secretWord(st) : null;
    if (ph === 'clues' && !isGuesser) view.myClues = st.submissions[pid] || null;

    const withAuthor = (c) => {
      const p = roster.get(c.pid);
      return { ...c, author: p ? p.name : '?' };
    };
    if (ph === 'review') {
      view.clueCount = st.clues.length;
      if (!isGuesser) view.clues = st.clues.map(withAuthor);
    }
    if (ph === 'guess' && isGuesser && st.mode === 'mesa') {
      // na mesa o adivinhador lê as dicas nos celulares dos outros
      view.clueCount = st.clues.length;
    } else if (ph === 'guess') {
      view.clues = st.clues.map((c) => {
        const full = withAuthor(c);
        return isGuesser && c.canceled ? { ...full, text: null, reason: null } : full;
      });
    }
    if (ph === 'result') {
      view.clues = st.clues.map(withAuthor);
      view.guess = st.guess;
      view.spoken = Boolean(st.spoken);
      view.outcome = st.outcome;
      view.autoOutcome = st.autoOutcome;
    }
    return view;
  }

  const api = { definition, viewFor, GameError, stem, CARDS_PER_GAME, MIN_PLAYERS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SemEcoGame = api;
})(typeof window !== 'undefined' ? window : globalThis);
