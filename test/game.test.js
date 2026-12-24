// Regras do Sem eco aplicadas pelo log de eventos da biblioteca de salas (sem rede).
const test = require('node:test');
const assert = require('node:assert');
const Salas = require('../vendor/salas.js');
const { definition, viewFor } = require('../game.js');

const WORDS = Array.from({ length: 80 }, (_, i) => `palavra${i}`);
const GAME = definition(WORDS);

/** Uma mesa de teste: cada ação vira um evento; o estado é sempre derivado do log inteiro. */
function table(names, options = { mode: 'mesa' }) {
  const events = [];
  let ts = 0;
  let seq = 0;
  const push = (type, by, data) => {
    const ev = { id: `ev${String(++seq).padStart(4, '0')}`, ts: ++ts, by, type, data };
    events.push(ev);
    const d = Salas.derive(GAME, events);
    if (d.rejected.has(ev.id)) {
      events.pop();
      throw new Error(d.rejected.get(ev.id));
    }
    return d;
  };
  const ids = names.map((n) => n.toLowerCase());
  push('$create', ids[0], { options });
  ids.forEach((id, i) => push('$join', id, { name: names[i] }));
  const t = {
    ids,
    events,
    // como o app: toda ação leva o `step` que a pessoa está vendo
    act: (by, type, data) => push(type, by, type.startsWith('$') ? data : { step: t.st.step, ...data }),
    get d() {
      return Salas.derive(GAME, events);
    },
    get st() {
      return t.d.state;
    },
    view: (pid) => viewFor(t.st, pid, t.d.roster, () => true),
    givers: () => t.ids.filter((id) => id !== t.st.guesserId && t.d.roster.isPresent(id)),
  };
  return t;
}

function playToReview(t) {
  const g = t.st.guesserId;
  t.act(g, 'pick', { number: 2 });
  for (const id of t.givers()) t.act(id, 'clue', { texts: Array.from({ length: t.st.perPlayer }, (_, i) => `dica${id}${i}`) });
}

test('rodada completa na mesa: escolher, dar dicas, conferir, marcar e avançar', () => {
  const t = table(['Ana', 'Bia', 'Caio', 'Duda']);
  assert.throws(() => t.act('bia', 'start'), /organiza/);
  t.act('ana', 'start');
  assert.equal(t.st.phase, 'pick');
  assert.equal(t.st.deck.length, 12);
  const g = t.st.guesserId;
  assert.equal(t.view(g).secret, null, 'quem adivinha não recebe a palavra');
  assert.ok(t.view(t.givers()[0]).card.length === 5);

  playToReview(t);
  assert.equal(t.st.phase, 'review');
  for (const id of t.givers()) t.act(id, 'ready');
  assert.equal(t.st.phase, 'guess');
  t.act(g, 'judge', { outcome: 'correct' });
  assert.equal(t.st.phase, 'result');
  const { step } = t.st;
  t.act(t.givers()[0], 'next');
  assert.throws(() => t.act(t.givers()[1], 'next', { step }), /já passou/, 'toque duplo não pula duas cartas');
  assert.equal(t.st.success, 1);
  assert.equal(t.st.round, 2);
  assert.notEqual(t.st.guesserId, g, 'a vez passa adiante');
});

test('com 3 pessoas cada um dá duas dicas', () => {
  const t = table(['Ana', 'Bia', 'Caio']);
  t.act('ana', 'start');
  assert.equal(t.st.perPlayer, 2);
  t.act(t.st.guesserId, 'pick', { number: 1 });
  assert.throws(() => t.act(t.givers()[0], 'clue', { texts: ['só'] }), /Preencha/);
});

test('quem adivinha fecha o app enquanto escolhe: a vez pula sozinha quando vira ausente', () => {
  const t = table(['Ana', 'Bia', 'Caio', 'Duda']);
  t.act('ana', 'start');
  const g = t.st.guesserId;
  const card = t.st.card;
  const other = t.ids.find((id) => id !== g);
  t.act(other, '$away', { player: g });
  assert.notEqual(t.st.guesserId, g);
  assert.equal(t.st.phase, 'pick');
  assert.equal(t.st.round, 1, 'a rodada não conta');
  assert.deepEqual(t.st.card, card, 'a mesma carta continua em jogo');
});

test('quem dá dica some no meio: o jogo segue sem esperar por ele', () => {
  const t = table(['Ana', 'Bia', 'Caio', 'Duda']);
  t.act('ana', 'start');
  const g = t.st.guesserId;
  t.act(g, 'pick', { number: 3 });
  const [a, b, c] = t.givers();
  t.act(a, 'clue', { texts: ['mar'] });
  t.act(b, 'clue', { texts: ['sol'] });
  assert.equal(t.st.phase, 'clues');
  t.act(g, '$away', { player: c });
  assert.equal(t.st.phase, 'review', 'não espera a dica de quem sumiu');
  t.act(a, 'ready');
  t.act(b, 'ready');
  assert.equal(t.st.phase, 'guess');
  // quem sumiu volta e é incluído de novo nas próximas rodadas
  t.act(c, '$back');
  assert.equal(t.d.roster.isPresent(c), true);
});

test('quem adivinha some depois das dicas: qualquer um pode pular a vez', () => {
  const t = table(['Ana', 'Bia', 'Caio', 'Duda']);
  t.act('ana', 'start');
  const g = t.st.guesserId;
  playToReview(t);
  for (const id of t.givers()) t.act(id, 'ready');
  assert.equal(t.st.phase, 'guess');
  const notHost = t.givers().find((id) => id !== 'ana');
  assert.throws(() => t.act(notHost, 'skipTurn'), /organiza/, 'com a pessoa presente, só quem organiza');
  t.act(notHost, '$away', { player: g });
  assert.equal(t.st.phase, 'guess', 'ausente na hora do palpite não pula sozinho');
  t.act(notHost, 'skipTurn');
  assert.equal(t.st.phase, 'pick');
  assert.notEqual(t.st.guesserId, g);
  assert.equal(t.st.round, 1);
});

test('quem organiza sai: a próxima pessoa assume e a partida continua', () => {
  const t = table(['Ana', 'Bia', 'Caio', 'Duda']);
  t.act('ana', 'start');
  t.act('ana', '$leave');
  assert.equal(t.d.roster.host().id, 'bia');
  assert.equal(t.view('bia').hostId, 'bia');
  assert.ok(['pick', 'clues'].includes(t.st.phase));
  assert.notEqual(t.st.guesserId, 'ana');
  // até o fim da partida, sem ninguém travar
  for (let guard = 0; t.st.phase !== 'end' && guard < 40; guard++) {
    const g = t.st.guesserId;
    if (t.st.phase === 'pick') playToReview(t);
    if (t.st.phase === 'review') for (const id of t.givers()) t.act(id, 'ready');
    if (t.st.phase === 'guess') t.act(g, 'judge', { outcome: 'wrong' });
    if (t.st.phase === 'result') t.act('bia', 'next');
  }
  assert.equal(t.st.phase, 'end');
  assert.equal(t.view('bia').early, false, 'foi até a última carta');
  t.act('bia', 'restart');
  assert.equal(t.st.phase, 'pick');
});

test('modo online corta dicas repetidas e a palavra secreta', () => {
  const t = table(['Ana', 'Bia', 'Caio', 'Duda'], { mode: 'online' });
  t.act('ana', 'start');
  const g = t.st.guesserId;
  t.act(g, 'pick', { number: 1 });
  const secret = t.st.card[0];
  const [a, b, c] = t.givers();
  t.act(a, 'clue', { texts: ['Praia'] });
  t.act(b, 'clue', { texts: ['praias'] });
  t.act(c, 'clue', { texts: [secret] });
  const reasons = Object.fromEntries(t.st.clues.map((x) => [x.pid, x.reason]));
  assert.equal(reasons[a], 'repetida');
  assert.equal(reasons[b], 'repetida');
  assert.equal(reasons[c], 'secreta');
});

test('mesmo log em outra ordem dá o mesmo jogo (sorteios iguais em todos os celulares)', () => {
  const t = table(['Ana', 'Bia', 'Caio', 'Duda']);
  t.act('ana', 'start');
  playToReview(t);
  const one = Salas.derive(GAME, t.events).state;
  const two = Salas.derive(GAME, [...t.events].reverse()).state;
  assert.deepEqual(one, two);
});

test('ação de uma rodada que já passou não cai na rodada seguinte', () => {
  const t = table(['Ana', 'Bia', 'Caio', 'Duda']);
  t.act('ana', 'start');
  playToReview(t);
  const giver = t.givers()[0];
  const old = t.st.step;
  for (const id of t.givers()) t.act(id, 'ready');
  t.act(t.st.guesserId, 'judge', { outcome: 'wrong' });
  t.act('ana', 'next');
  t.act(t.st.guesserId, 'pick', { number: 1 });
  // celular atrasado ainda vendo a revisão da rodada anterior
  assert.throws(() => t.act(giver, 'ready', { step: old }), /já passou/);
  assert.throws(() => t.act(giver, 'clue', { step: old, texts: ['x'] }), /já passou/);
  assert.throws(() => t.act(giver, 'ready', { step: undefined }), /já passou/, 'sem `step` também não vale');
});

test('cortar dica e corrigir resultado dizem o estado desejado (toques simultâneos não se anulam)', () => {
  const t = table(['Ana', 'Bia', 'Caio', 'Duda'], { mode: 'online' });
  t.act('ana', 'start');
  playToReview(t);
  const [a, b] = t.givers();
  const clue = t.st.clues[0];
  t.act(a, 'toggle', { id: clue.id, canceled: true });
  t.act(b, 'toggle', { id: clue.id, canceled: true }); // ao mesmo tempo: continua cortada
  assert.equal(t.st.clues.find((c) => c.id === clue.id).canceled, true);
  assert.throws(() => t.act(a, 'toggle', { id: clue.id }), /fica ou sai/);
  for (const id of t.givers()) t.act(id, 'ready');
  t.act(t.st.guesserId, 'guess', { text: 'nada-a-ver' });
  assert.equal(t.st.outcome, 'wrong');
  t.act(a, 'override', { outcome: 'correct' });
  t.act(b, 'override', { outcome: 'correct' });
  assert.equal(t.st.outcome, 'correct');
});

test('mesa vota e tira alguém: a vez passa se era a pessoa que adivinhava', () => {
  const t = table(['Ana', 'Bia', 'Caio', 'Duda', 'Edu']);
  t.act('ana', 'start');
  const g = t.st.guesserId;
  const voters = t.ids.filter((id) => id !== g).slice(0, 2);
  t.act(voters[0], '$kick', { player: g, vote: true });
  assert.equal(t.st.guesserId, g);
  t.act(voters[1], '$kick', { player: g, vote: true });
  assert.notEqual(t.st.guesserId, g);
  assert.equal(t.st.phase, 'pick');
  assert.ok(!t.view(voters[0]).players.some((p) => p.id === g));
});

test('quem organiza encerra antes: a carta em andamento não conta, a que já tem resultado conta', () => {
  const t = table(['Ana', 'Bia', 'Caio', 'Duda']);
  assert.throws(() => t.act('ana', 'finish'), /Não tem partida/);
  t.act('ana', 'start');
  assert.throws(() => t.act('bia', 'finish'), /Só quem organiza/);
  playToReview(t);
  t.act('ana', 'finish');
  assert.equal(t.st.phase, 'end');
  assert.equal(t.st.history.length, 0);
  assert.equal(t.view('bia').early, true);
  assert.throws(() => t.act('ana', 'finish'), /Não tem partida/);

  t.act('ana', 'restart');
  playToReview(t);
  for (const id of t.givers()) t.act(id, 'ready');
  t.act(t.st.guesserId, 'judge', { outcome: 'correct' });
  t.act('ana', 'finish');
  assert.equal(t.st.phase, 'end');
  assert.equal(t.st.success, 1);
  assert.equal(t.view('bia').early, true, 'ainda tinha carta: a partida não ganha nota');
});

test('mudar a lista de palavras muda a versão do jogo', () => {
  assert.equal(definition(WORDS).version, definition([...WORDS]).version);
  assert.notEqual(definition(WORDS).version, definition(WORDS.slice(1)).version);
});
