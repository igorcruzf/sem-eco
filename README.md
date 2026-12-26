# Sem eco

Jogo cooperativo de palavras para jogar em grupo, presencialmente, cada pessoa no seu celular. De 3 pessoas para cima, sem limite.

1. Na sua vez, você escolhe um número de 1 a 5 sem ver a carta. Os outros veem as 5 palavras e qual você escolheu.
2. Cada um escreve uma dica de uma palavra só (com 3 jogadores, duas dicas cada).
3. Quando todo mundo escreveu, as dicas abrem. Ninguém dá "pronto".
   **Modo na mesa** (padrão): a dica de cada um fica grande na tela, com o celular na horizontal. O grupo compara sem quem adivinha ver, e quem anulou (dica igual ou da mesma família de outra) não mostra a sua. Tocar na dica a esconde, para quem escreveu duas e só anulou uma.
   **Modo tudo online**: o app corta as repetidas sozinho, o grupo confere, e um toque de qualquer pessoa mostra o que sobrou para quem adivinha, no próprio celular.
4. Quem adivinha dá um palpite: na mesa, falado em voz alta (depois marca "Acertei" ou "Errei"); online, digitado. Errar perde esta carta e a próxima; passar perde só esta.
5. São 13 cartas. O placar é quantas o grupo acertou. Com mais de 13 pessoas, nem todo mundo adivinha numa partida: a seguinte continua de onde a vez parou.

## Como funciona

Site 100% estático (GitHub Pages). A partida não mora em nenhum celular específico: é um log de eventos que todos os aparelhos da sala guardam e trocam entre si pela [biblioteca de salas da Igoteca](https://github.com/igorcruzf/academia_boardgame_backend) (`vendor/salas.js`), usando o retransmissor da Igoteca e dois brokers MQTT públicos ao mesmo tempo. Por isso:

- **fechar a aba ou o navegador não tira ninguém do jogo**: abrindo o site de novo aparece "Voltar para a sala";
- entrar com o mesmo nome em outro celular pergunta "é você?" e continua de onde parou;
- quem organiza pode sair: a próxima pessoa que chegou assume;
- quem some por mais de um minuto fica "ausente" e o jogo não fica esperando por essa pessoa;
- na aba **Mesa**, dá para votar e tirar alguém: sai com os votos de metade da mesa (pelo menos 2).

| Arquivo | O que faz |
|---|---|
| `game.js` | Regras, placar e o que cada jogador pode ver |
| `vendor/salas.js` | Biblioteca de salas (cópia de `lib/dist/salas.js` do repositório do backend) |
| `app.js` | Telas |
| `/mesa.js`, `/avatar.js`, `/base.js` | Da [Igoteca](https://github.com/igorcruzf/igorcruzf.github.io), os mesmos em todos os jogos: a aba "Mesa"; o avatar de cada pessoa; a sala, os toques e a arrumação das telas |
| `words.js` | Banco de palavras (edite à vontade) |

## Rodar localmente

```bash
npm start   # http://localhost:3000
```

`/mesa.js`, `/avatar.js` e `/base.js` vêm da pasta `igorcruzf.github.io`, se ela estiver ao lado desta, ou do site.
