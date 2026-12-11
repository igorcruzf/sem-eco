// Sem eco — regras do jogo. Roda no navegador de quem cria a sala (e no Node, para testes).
(function (root) {
  'use strict';

  const CARDS_PER_GAME = 13;
  const MIN_PLAYERS = 3;
  const MAX_PLAYERS = 12;
  const GRACE_MS = 15000;
  const COLORS = ['#FFD84D', '#7FE3B8', '#FF9CC2', '#8FCBFF', '#FFB36B', '#C7A6FF', '#B6E86A', '#FF8C7A', '#6FE0E8', '#F2C2FF', '#E8D9A0', '#A8F0D8'];

  // ---------- utilidades ----------

  function randomInt(n) {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0] % n;
  }

  function uid() {
    const chars = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from({ length: 12 }, () => chars[randomInt(chars.length)]).join('');
  }

  function roomCode() {
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    return Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join('');
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Normaliza para comparar dicas: minúsculas, sem acento, só letras/números, plural simples removido.
  function norm(text) {
    return String(text || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  }

  function stem(text) {
    let n = norm(text);
    if (n.length > 4 && (n.endsWith('oes') || n.endsWith('aes'))) n = n.slice(0, -3) + 'ao';
    else if (n.length > 4 && n.endsWith('res')) n = n.slice(0, -2);
    else if (n.length > 3 && n.endsWith('s')) n = n.slice(0, -1);
    return n;
  }

  const cleanName = (name) => String(name || '').replace(/\s+/g, ' ').trim().slice(0, 18);
  const cleanClue = (text) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 28);

  class GameError extends Error {}

  // ---------- sala ----------

  class Room {
    constructor(words, data) {
      this.words = words;
      this.onChange = () => {};
      this.timers = new Map();
      Object.assign(
        this,
        {
          code: roomCode(),
          // 'mesa': cada um mostra o celular e o grupo corta as dicas na mão. 'online': tudo pelo app.
          mode: 'mesa',
          players: [],
          hostId: null,
          phase: 'lobby',
          deck: [],
          card: null,
          number: null,
          guesserId: null,
          turn: 0,
          submissions: {},
          ready: {}, // quem já confirmou as dicas na conferência
          clues: [],
          guess: null,
          outcome: null,
          autoOutcome: null,
          success: 0,
          lost: 0,
          round: 0,
          history: [],
        },
        data || {}
      );
      // depois de restaurar, ninguém está conectado até reconectar
      for (const p of this.players) {
        p.online = 0;
        p.offlineSince = Date.now();
      }
    }

    toJSON() {
      const { words, onChange, timers, ...rest } = this;
      void words; void onChange; void timers;
      return rest;
    }

    // ---- jogadores ----

    player(id) {
      return this.players.find((p) => p.id === id);
    }

    join(name, pid) {
      if (pid && this.player(pid)) return pid;
      name = cleanName(name);
      if (!name) throw new GameError('Escreva seu nome.');
      if (this.players.length >= MAX_PLAYERS) throw new GameError('Essa sala está cheia.');
      if (this.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new GameError('Já tem alguém com esse nome na sala.');
      const used = new Set(this.players.map((p) => p.color));
      const color = COLORS.find((c) => !used.has(c)) || COLORS[this.players.length % COLORS.length];
      const p = { id: uid(), name, color, online: 0, offlineSince: null };
      this.players.push(p);
      if (!this.hostId) this.hostId = p.id;
      this.changed();
      return p.id;
    }

    connect(pid) {
      const p = this.player(pid);
      if (!p) return;
      p.online += 1;
      p.offlineSince = null;
      this.changed();
    }

    disconnect(pid) {
      const p = this.player(pid);
      if (!p) return;
      p.online = Math.max(0, p.online - 1);
      if (p.online === 0) p.offlineSince = Date.now();
      this.changed();
      // Só para de esperar a dica de quem caiu se não voltar logo
      clearTimeout(this.timers.get(pid));
      this.timers.set(
        pid,
        setTimeout(() => {
          const still = this.player(pid);
          if (still && !this.isOnline(still) && (this.phase === 'clues' || this.phase === 'review')) {
            this.checkCluesDone();
            this.checkReviewDone();
            this.changed();
          }
        }, GRACE_MS + 500)
      );
    }

    isOnline(p) {
      return Boolean(p && p.online > 0);
    }

    isPresent(p) {
      return this.isOnline(p) || Boolean(p && p.offlineSince && Date.now() - p.offlineSince < GRACE_MS);
    }

    changed() {
      this.onChange();
    }

    // ---- jogo ----

    cluesPerPlayer() {
      return this.players.length === 3 ? 2 : 1;
    }

    requiredGivers() {
      return this.players.filter((p) => p.id !== this.guesserId && this.isPresent(p));
    }

    startGame() {
      const pool = shuffle(this.words);
      this.deck = [];
      for (let i = 0; i < CARDS_PER_GAME; i++) this.deck.push(pool.slice(i * 5, i * 5 + 5));
      this.success = 0;
      this.lost = 0;
      this.round = 0;
      this.history = [];
      this.turn = randomInt(this.players.length);
      this.startRound(true);
    }

    nextGuesser(keepCurrent) {
      const n = this.players.length;
      for (let step = keepCurrent ? 0 : 1; step <= n; step++) {
        const idx = (this.turn + step) % n;
        if (this.isOnline(this.players[idx]) || step === n) {
          this.turn = idx;
          return this.players[idx].id;
        }
      }
      return this.players[0].id;
    }

    startRound(keepCurrent) {
      this.card = this.deck.shift();
      this.round += 1;
      this.number = null;
      this.submissions = {};
      this.ready = {};
      this.clues = [];
      this.guess = null;
      this.spoken = false;
      this.outcome = null;
      this.autoOutcome = null;
      this.guesserId = this.nextGuesser(keepCurrent);
      this.phase = 'pick';
    }

    secretWord() {
      return this.card && this.number ? this.card[this.number - 1] : null;
    }

    checkCluesDone() {
      if (this.phase !== 'clues') return;
      const givers = this.requiredGivers();
      if (givers.length === 0) return;
      if (givers.every((p) => this.submissions[p.id])) this.buildReview();
    }

    buildReview() {
      const secret = stem(this.secretWord());
      const list = [];
      for (const p of this.players) {
        for (const text of this.submissions[p.id] || []) list.push({ id: uid(), pid: p.id, text, canceled: false, reason: null });
      }
      // No modo mesa o grupo decide sozinho, comparando os celulares.
      if (this.mode === 'online') {
        const counts = new Map();
        for (const c of list) counts.set(stem(c.text), (counts.get(stem(c.text)) || 0) + 1);
        for (const c of list) {
          const s = stem(c.text);
          if (!s) {
            c.canceled = true;
            c.reason = 'vazia';
          } else if (s === secret || (s.length >= 4 && secret.length >= 4 && (s.includes(secret) || secret.includes(s)))) {
            c.canceled = true;
            c.reason = 'secreta';
          } else if (counts.get(s) > 1) {
            c.canceled = true;
            c.reason = 'repetida';
          }
        }
      }
      this.clues = shuffle(list);
      this.ready = {};
      this.phase = 'review';
    }

    // Vai para o adivinhador só quando todo mundo que dá dica confirmou.
    checkReviewDone() {
      if (this.phase !== 'review') return;
      const givers = this.requiredGivers();
      if (givers.length === 0) return;
      if (givers.every((p) => this.ready[p.id])) this.phase = 'guess';
    }

    finishRound(guessText) {
      this.guess = guessText;
      if (guessText === null) this.autoOutcome = 'skip';
      else this.autoOutcome = stem(guessText) === stem(this.secretWord()) ? 'correct' : 'wrong';
      this.outcome = this.autoOutcome;
      this.phase = 'result';
    }

    applyOutcome() {
      const g = this.player(this.guesserId);
      const entry = { word: this.secretWord(), guess: this.guess, outcome: this.outcome, guesser: g ? g.name : '?', burned: null };
      if (this.outcome === 'correct') {
        this.success += 1;
      } else if (this.outcome === 'skip') {
        this.lost += 1;
      } else {
        this.lost += 1;
        if (this.deck.length > 0) {
          this.deck.shift();
          this.lost += 1;
          entry.burned = true;
        } else if (this.success > 0) {
          this.success -= 1;
          this.lost += 1;
          entry.burned = 'success';
        }
      }
      this.history.push(entry);
    }

    // ---- visão personalizada (o adivinhador nunca recebe a palavra) ----

    viewFor(pid) {
      const isGuesser = pid === this.guesserId;
      const ph = this.phase;
      const view = {
        code: this.code,
        me: pid,
        hostId: this.hostId,
        phase: ph,
        mode: this.mode,
        minPlayers: MIN_PLAYERS,
        total: CARDS_PER_GAME,
        round: this.round,
        deckLeft: this.deck.length,
        success: this.success,
        lost: this.lost,
        guesserId: this.guesserId,
        perPlayer: this.cluesPerPlayer(),
        players: this.players.map((p) => ({
          id: p.id,
          name: p.name,
          color: p.color,
          online: this.isOnline(p),
          submitted: ph === 'clues' ? Boolean(this.submissions[p.id]) : false,
          ready: ph === 'review' ? Boolean(this.ready[p.id]) : false,
        })),
        history: this.history,
      };
      if (ph === 'lobby' || ph === 'end') return view;

      view.card = this.card && (!isGuesser || ph === 'result') ? this.card : null;
      view.number = this.number;
      view.secret = !isGuesser || ph === 'result' ? this.secretWord() : null;
      if (ph === 'clues' && !isGuesser) view.myClues = this.submissions[pid] || null;

      const withAuthor = (c) => {
        const p = this.player(c.pid);
        return { ...c, author: p ? p.name : '?' };
      };
      if (ph === 'review') {
        view.clueCount = this.clues.length;
        view.meReady = Boolean(this.ready[pid]);
        if (!isGuesser) view.clues = this.clues.map(withAuthor);
      }
      if (ph === 'guess' && isGuesser && this.mode === 'mesa') {
        // na mesa o adivinhador lê as dicas nos celulares dos outros
        view.clueCount = this.clues.length;
        view.aliveCount = this.clues.filter((c) => !c.canceled).length;
      } else if (ph === 'guess') {
        view.clues = this.clues.map((c) => {
          const full = withAuthor(c);
          return isGuesser && c.canceled ? { ...full, text: null, reason: null } : full;
        });
      }
      if (ph === 'result') {
        view.clues = this.clues.map(withAuthor);
        view.guess = this.guess;
        view.spoken = Boolean(this.spoken);
        view.outcome = this.outcome;
        view.autoOutcome = this.autoOutcome;
      }
      return view;
    }

    // ---- ações ----

    act(pid, body) {
      const me = this.player(pid);
      if (!me) throw new GameError('Você não está nesta sala.');
      const isHost = pid === this.hostId;
      const isGuesser = pid === this.guesserId;

      switch (body.type) {
        case 'start':
        case 'restart': {
          if (!isHost) throw new GameError('Só quem criou a sala pode começar.');
          if (!['lobby', 'end'].includes(this.phase)) throw new GameError('A partida já está rolando.');
          if (this.players.filter((p) => this.isOnline(p)).length < MIN_PLAYERS) throw new GameError(`Precisa de pelo menos ${MIN_PLAYERS} pessoas.`);
          this.startGame();
          break;
        }
        case 'setMode': {
          if (!isHost) throw new GameError('Só quem criou a sala muda o modo.');
          if (!['lobby', 'end'].includes(this.phase)) throw new GameError('Dá para mudar o modo só entre partidas.');
          this.mode = body.mode === 'online' ? 'online' : 'mesa';
          break;
        }
        case 'pick': {
          if (this.phase !== 'pick' || !isGuesser) throw new GameError('Não é sua vez de escolher.');
          const n = Number(body.number);
          if (!Number.isInteger(n) || n < 1 || n > 5) throw new GameError('Escolha um número de 1 a 5.');
          this.number = n;
          this.phase = 'clues';
          break;
        }
        case 'clue': {
          if (this.phase !== 'clues' || isGuesser) throw new GameError('Agora não dá pra mandar dica.');
          const texts = (Array.isArray(body.texts) ? body.texts : []).map(cleanClue);
          if (texts.length !== this.cluesPerPlayer() || texts.some((t) => !t)) throw new GameError('Preencha sua dica.');
          if (texts.some((t) => /\s/.test(t))) throw new GameError('Cada dica precisa ser uma palavra só.');
          this.submissions[pid] = texts;
          this.checkCluesDone();
          break;
        }
        case 'unclue': {
          if (this.phase !== 'clues' || isGuesser) throw new GameError('Agora não dá pra editar.');
          delete this.submissions[pid];
          break;
        }
        case 'toggle': {
          if (this.phase !== 'review' || isGuesser) throw new GameError('Agora não dá pra mexer nas dicas.');
          const c = this.clues.find((x) => x.id === body.id);
          if (!c) throw new GameError('Dica não encontrada.');
          if (this.mode === 'mesa' && c.pid !== pid) throw new GameError('Cada um corta a própria dica.');
          c.canceled = !c.canceled;
          c.reason = c.canceled ? 'manual' : null;
          this.ready = {};
          break;
        }
        case 'ready': {
          if (this.phase !== 'review' || isGuesser) throw new GameError('Agora não dá pra confirmar.');
          if (body.ready === false) delete this.ready[pid];
          else this.ready[pid] = true;
          this.checkReviewDone();
          break;
        }
        case 'guess': {
          if (this.phase !== 'guess' || !isGuesser) throw new GameError('Não é sua vez de chutar.');
          const text = cleanClue(body.text);
          if (!text) throw new GameError('Escreva seu palpite.');
          if (!this.clues.some((c) => !c.canceled)) throw new GameError('Sem dicas válidas: só dá pra passar.');
          this.finishRound(text);
          break;
        }
        case 'judge': {
          // Modo mesa: o palpite é falado em voz alta e a pessoa só marca o resultado.
          if (this.phase !== 'guess' || this.mode !== 'mesa') throw new GameError('Agora não dá pra marcar o resultado.');
          if (!isGuesser) throw new GameError('Quem marca é quem está adivinhando.');
          const outcome = ['correct', 'wrong', 'skip'].includes(body.outcome) ? body.outcome : null;
          if (!outcome) throw new GameError('Resultado inválido.');
          if (outcome !== 'skip' && !this.clues.some((c) => !c.canceled)) throw new GameError('Sem dicas válidas: só dá pra passar.');
          this.guess = null;
          this.spoken = outcome !== 'skip';
          this.autoOutcome = outcome;
          this.outcome = outcome;
          this.phase = 'result';
          break;
        }
        case 'pass': {
          if (this.phase !== 'guess' || !isGuesser) throw new GameError('Não é sua vez.');
          this.finishRound(null);
          break;
        }
        case 'override': {
          if (this.phase !== 'result' || this.autoOutcome === 'skip') throw new GameError('Nada para corrigir.');
          if (isGuesser) throw new GameError('Quem decide são os outros jogadores.');
          this.outcome = this.outcome === 'correct' ? 'wrong' : 'correct';
          break;
        }
        case 'next': {
          if (body.round && (body.round !== this.round || this.phase !== 'result')) return; // outra pessoa já avançou
          if (this.phase !== 'result') throw new GameError('A rodada ainda não acabou.');
          this.applyOutcome();
          if (this.deck.length === 0) {
            this.phase = 'end';
            this.card = null;
          } else {
            this.startRound(false);
          }
          break;
        }
        case 'skipTurn': {
          if (!isHost) throw new GameError('Só quem criou a sala pode pular a vez.');
          if (!['pick', 'clues', 'review', 'guess'].includes(this.phase)) throw new GameError('Nada para pular.');
          this.deck.unshift(this.card);
          this.round -= 1;
          this.startRound(false);
          break;
        }
        case 'leave': {
          if (isHost) throw new GameError('Quem criou a sala encerra a sala.');
          const wasGuesser = isGuesser && !['lobby', 'end'].includes(this.phase);
          this.players = this.players.filter((p) => p.id !== pid);
          if (wasGuesser) {
            this.turn = this.turn % this.players.length;
            this.deck.unshift(this.card);
            this.round -= 1;
            this.startRound(true);
          } else {
            const idx = this.players.findIndex((p) => p.id === this.guesserId);
            this.turn = idx >= 0 ? idx : Math.min(this.turn, this.players.length - 1);
          }
          this.checkCluesDone();
          this.checkReviewDone();
          break;
        }
        default:
          throw new GameError('Ação desconhecida.');
      }
      this.changed();
    }
  }

  const api = { Room, GameError, roomCode, CARDS_PER_GAME, MIN_PLAYERS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SemEcoGame = api;
})(typeof window !== 'undefined' ? window : globalThis);
