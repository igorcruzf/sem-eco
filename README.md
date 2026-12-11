# Sem eco

Jogo cooperativo de palavras para jogar em grupo, presencialmente, cada pessoa no seu celular.

1. Na sua vez, você escolhe um número de 1 a 5 sem ver a carta. Os outros veem as 5 palavras e qual você escolheu.
2. Cada um escreve uma dica de uma palavra só (com 3 jogadores, duas dicas cada).
3. Cada um confere as dicas e dá **pronto**; só vai para quem adivinha quando todo mundo der pronto.
   **Modo na mesa** (padrão): todo mundo vira o celular na horizontal e compara as dicas. Cada um corta a própria dica se for igual ou da mesma família de outra.
   **Modo tudo online**: o app corta as repetidas sozinho e quem adivinha lê as dicas no próprio celular.
4. Quem adivinha dá um palpite: na mesa, falado em voz alta (depois marca "Acertei" ou "Errei"); online, digitado. Errar perde esta carta e a próxima; passar perde só esta.
5. São 13 cartas. O placar é quantas o grupo acertou.

## Como funciona

Site 100% estático (GitHub Pages). Quem cria a sala hospeda a partida no próprio navegador; os outros celulares se conectam direto nele via WebRTC ([PeerJS](https://peerjs.com/), usando o servidor público de sinalização deles). Por isso **quem criou a sala precisa deixar a página aberta** durante o jogo. Se essa pessoa recarregar a página, a sala volta sozinha.

| Arquivo | O que faz |
|---|---|
| `game.js` | Regras, placar e o que cada jogador pode ver |
| `net.js` | Conexão entre os celulares |
| `app.js` | Telas |
| `words.js` | Banco de palavras (edite à vontade) |

## Rodar localmente

```bash
npm start   # http://localhost:3000
```
