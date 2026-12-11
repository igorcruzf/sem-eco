// Sem eco — rede. Quem cria a sala vira o "servidor": as regras rodam no navegador dele
// e os outros celulares se conectam direto nele (WebRTC via PeerJS). Não precisa de backend.
(function (root) {
  'use strict';

  const PREFIX = 'semeco-v1-';
  const peerId = (code) => PREFIX + code;

  // ---------- quem criou a sala ----------

  class HostNet {
    constructor(room, myPid, { onView, onStatus }) {
      this.room = room;
      this.myPid = myPid;
      this.onView = onView;
      this.onStatus = onStatus;
      this.conns = new Set();
      this.peer = null;
      this.closed = false;
      this.pending = false;
      room.onChange = () => this.schedule();
    }

    // Abre a sala no servidor de sinalização. isNew=true troca o código se já estiver em uso.
    start(isNew) {
      return new Promise((resolve, reject) => {
        let settled = false;
        const peer = new Peer(peerId(this.room.code));
        this.peer = peer;
        peer.on('open', () => {
          this.onStatus(true);
          if (!settled) {
            settled = true;
            resolve();
          }
        });
        peer.on('connection', (conn) => this.accept(conn));
        peer.on('disconnected', () => {
          this.onStatus(false);
          if (!this.closed && !peer.destroyed) setTimeout(() => !peer.destroyed && peer.reconnect(), 1500);
        });
        peer.on('error', (err) => {
          if (err.type === 'unavailable-id') {
            peer.destroy();
            if (isNew) {
              this.room.code = SemEcoGame.roomCode();
              this.start(true).then(resolve, reject);
            } else {
              // a sessão antiga ainda está presa no servidor; tenta de novo em instantes
              this.onStatus(false);
              setTimeout(() => this.start(false).then(resolve, reject), 3000);
            }
            settled = true;
            return;
          }
          if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
            this.onStatus(false);
            if (!settled) {
              settled = true;
              reject(new Error('Sem conexão com a internet. Confira a rede e tente de novo.'));
            }
          }
        });
      });
    }

    accept(conn) {
      conn.on('data', (msg) => this.handle(conn, msg));
      conn.on('close', () => this.drop(conn));
      conn.on('error', () => this.drop(conn));
    }

    drop(conn) {
      if (!this.conns.has(conn)) return;
      this.conns.delete(conn);
      if (conn.pid) this.room.disconnect(conn.pid);
    }

    handle(conn, msg) {
      if (!msg || typeof msg !== 'object') return;
      const reply = (data) => conn.open && conn.send({ t: 'res', rid: msg.rid, ...data });
      try {
        if (msg.t === 'join') {
          const pid = this.room.join(msg.name, msg.pid);
          if (!this.conns.has(conn)) {
            conn.pid = pid;
            this.conns.add(conn);
            this.room.connect(pid);
          }
          reply({ ok: { pid, code: this.room.code } });
        } else if (msg.t === 'act') {
          if (!conn.pid) throw new Error('Entre na sala primeiro.');
          this.room.act(conn.pid, msg.body || {});
          reply({ ok: true });
          if (msg.body && msg.body.type === 'leave') setTimeout(() => conn.close(), 200);
        }
      } catch (e) {
        reply({ error: e.message || 'Não deu certo.' });
      }
    }

    // Junta várias mudanças seguidas num envio só.
    schedule() {
      if (this.pending) return;
      this.pending = true;
      queueMicrotask(() => {
        this.pending = false;
        this.broadcast();
      });
    }

    broadcast() {
      for (const conn of this.conns) {
        if (conn.open && conn.pid) conn.send({ t: 'view', view: this.room.viewFor(conn.pid) });
      }
      try {
        sessionStorage.setItem('semeco:room', JSON.stringify(this.room));
      } catch { /* sem espaço: segue o jogo */ }
      this.onView(this.room.viewFor(this.myPid));
    }

    async act(body) {
      this.room.act(this.myPid, body);
    }

    close() {
      this.closed = true;
      for (const conn of this.conns) if (conn.open) conn.send({ t: 'closed' });
      sessionStorage.removeItem('semeco:room');
      setTimeout(() => this.peer && this.peer.destroy(), 300);
    }
  }

  // ---------- quem entrou na sala ----------

  class ClientNet {
    constructor(code, { onView, onStatus, onClosed }) {
      this.code = code;
      this.onView = onView;
      this.onStatus = onStatus;
      this.onClosed = onClosed;
      this.peer = null;
      this.conn = null;
      this.pid = null;
      this.name = null;
      this.rid = 0;
      this.waiting = new Map();
      this.closed = false;
      this.retry = null;
    }

    // Primeira entrada (ou volta depois de recarregar). Resolve com o id do jogador.
    join(name, pid) {
      this.name = name;
      this.pid = pid || null;
      return new Promise((resolve, reject) => {
        this.firstJoin = { resolve, reject };
        this.ensurePeer();
      });
    }

    ensurePeer() {
      if (this.peer && !this.peer.destroyed) {
        if (this.peer.disconnected) this.peer.reconnect();
        else this.dial();
        return;
      }
      const peer = new Peer();
      this.peer = peer;
      peer.on('open', () => this.dial());
      peer.on('disconnected', () => {
        this.onStatus(false);
        this.later();
      });
      peer.on('error', (err) => {
        if (err.type === 'peer-unavailable') {
          if (this.firstJoin && !this.pid) {
            this.fail('Sala não encontrada. Confira o código e se quem criou a sala está com o site aberto.');
            return;
          }
          this.onStatus(false);
          this.later();
          return;
        }
        if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
          if (this.firstJoin && !this.pid) this.fail('Sem conexão com a internet. Confira a rede e tente de novo.');
          else {
            this.onStatus(false);
            this.later();
          }
        }
      });
    }

    fail(message) {
      const fj = this.firstJoin;
      this.firstJoin = null;
      this.destroy();
      if (fj) fj.reject(new Error(message));
    }

    later() {
      if (this.closed || this.retry) return;
      this.retry = setTimeout(() => {
        this.retry = null;
        this.ensurePeer();
      }, 2000);
    }

    dial() {
      if (this.closed) return;
      if (this.conn) this.conn.close();
      const conn = this.peer.connect(peerId(this.code), { reliable: true });
      this.conn = conn;
      const timeout = setTimeout(() => {
        if (!conn.open && this.conn === conn) {
          conn.close();
          if (this.firstJoin && !this.pid) this.fail('A sala não respondeu. Confira o código e se quem criou a sala está com o site aberto.');
          else this.later();
        }
      }, 12000);
      conn.on('open', async () => {
        clearTimeout(timeout);
        try {
          const res = await this.request({ t: 'join', name: this.name, pid: this.pid });
          this.pid = res.pid;
          this.onStatus(true);
          if (this.firstJoin) {
            this.firstJoin.resolve(res.pid);
            this.firstJoin = null;
          }
        } catch (e) {
          if (this.firstJoin) this.fail(e.message);
        }
      });
      conn.on('data', (msg) => this.handle(msg));
      conn.on('close', () => {
        if (this.conn !== conn || this.closed) return;
        this.onStatus(false);
        this.later();
      });
      conn.on('error', () => {});
    }

    handle(msg) {
      if (!msg) return;
      if (msg.t === 'view') this.onView(msg.view);
      else if (msg.t === 'closed') {
        this.destroy();
        this.onClosed();
      } else if (msg.t === 'res') {
        const w = this.waiting.get(msg.rid);
        if (!w) return;
        this.waiting.delete(msg.rid);
        if (msg.error) w.reject(new Error(msg.error));
        else w.resolve(msg.ok);
      }
    }

    request(msg) {
      return new Promise((resolve, reject) => {
        if (!this.conn || !this.conn.open) return reject(new Error('Sem conexão com a sala. Tentando de novo...'));
        const rid = ++this.rid;
        this.waiting.set(rid, { resolve, reject });
        this.conn.send({ ...msg, rid });
        setTimeout(() => {
          if (this.waiting.delete(rid)) reject(new Error('A sala demorou para responder.'));
        }, 8000);
      });
    }

    act(body) {
      return this.request({ t: 'act', body });
    }

    destroy() {
      this.closed = true;
      clearTimeout(this.retry);
      if (this.peer) this.peer.destroy();
    }

    close() {
      this.destroy();
    }
  }

  root.SemEcoNet = { HostNet, ClientNet };
})(window);
