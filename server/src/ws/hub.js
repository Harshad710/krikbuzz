import { WebSocket, WebSocketServer } from 'ws';
import { getBallsSince, matchExists } from '../services/matchService.js';

export const DEFAULT_HEARTBEAT_MS = 30_000;

function rejectUpgrade(socket, statusCode, message) {
  socket.write(
    `HTTP/1.1 ${statusCode} ${message}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${message}`
  );
  socket.destroy();
}

function serializeBall(ball) {
  return JSON.stringify({
    type: 'ball',
    ...ball,
    seq: ball.seq,
    sentAt: Date.now(),
  });
}

export function createWsHub({
  server,
  heartbeatMs = DEFAULT_HEARTBEAT_MS,
  getBalls = getBallsSince,
  hasMatch = matchExists,
} = {}) {
  const wss = new WebSocketServer({ noServer: true });
  const clientsByMatch = new Map();

  function addClient(client) {
    let set = clientsByMatch.get(client.matchId);
    if (!set) {
      set = new Set();
      clientsByMatch.set(client.matchId, set);
    }
    set.add(client);
  }

  function removeClient(client) {
    const set = clientsByMatch.get(client.matchId);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) {
      clientsByMatch.delete(client.matchId);
    }
  }

  async function handleConnection(ws, { matchId, since }) {
    const client = {
      ws,
      matchId,
      mode: since === null ? 'live' : 'buffering',
      queue: [],
      lastSentSeq: since,
      isAlive: true,
    };

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('close', () => {
      client.queue = [];
      removeClient(client);
    });

    ws.on('error', () => {
      client.queue = [];
      removeClient(client);
    });

    // 1. Add socket before replay so live balls buffer during the DB query.
    addClient(client);

    if (since === null) return;

    try {
      // 2. Query and send balls with seq > since, ascending.
      const { balls } = await getBalls(matchId, since);
      if (ws.readyState !== WebSocket.OPEN) return;

      for (const ball of balls) {
        if (ball.seq <= client.lastSentSeq) continue;
        ws.send(serializeBall(ball));
        client.lastSentSeq = ball.seq;
      }

      // 3. Flush buffered live balls, skipping any already sent.
      for (const entry of client.queue) {
        if (entry.seq <= client.lastSentSeq) continue;
        if (ws.readyState !== WebSocket.OPEN) return;
        ws.send(entry.payload);
        client.lastSentSeq = entry.seq;
      }

      // 4. Switch to live.
      client.queue = [];
      client.mode = 'live';
    } catch (err) {
      console.error('WS replay failed:', err.message);
      removeClient(client);
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1011, 'Replay failed');
      }
    }
  }

  async function onUpgrade(req, socket, head) {
    let url;
    try {
      url = new URL(req.url ?? '', `http://${req.headers.host || 'localhost'}`);
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    if (url.pathname !== '/ws') return;

    const matchId = url.searchParams.get('matchId')?.trim() ?? '';
    if (!matchId || matchId.length > 64) {
      rejectUpgrade(socket, 400, 'Invalid matchId');
      return;
    }

    const rawSince = url.searchParams.get('since');
    let since = null;
    if (rawSince !== null) {
      if (!/^\d+$/.test(rawSince)) {
        rejectUpgrade(socket, 400, 'Invalid since');
        return;
      }
      since = Number(rawSince);
    }

    try {
      const exists = await hasMatch(matchId);
      if (!exists) {
        rejectUpgrade(socket, 404, 'Match not found');
        return;
      }
    } catch (err) {
      console.error('WS upgrade lookup failed:', err.message);
      rejectUpgrade(socket, 500, 'Internal Server Error');
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      handleConnection(ws, { matchId, since });
    });
  }

  server.on('upgrade', onUpgrade);

  const heartbeat = setInterval(() => {
    for (const set of clientsByMatch.values()) {
      for (const client of [...set]) {
        if (!client.isAlive) {
          removeClient(client);
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        client.ws.ping();
      }
    }
  }, heartbeatMs);
  heartbeat.unref?.();

  function broadcastBall(matchId, ball) {
    const set = clientsByMatch.get(matchId);
    if (!set || set.size === 0) return;

    const payload = serializeBall(ball);
    for (const client of set) {
      if (client.mode === 'buffering') {
        client.queue.push({ seq: ball.seq, payload });
      } else if (client.ws.readyState === WebSocket.OPEN) {
        if (client.lastSentSeq !== null && ball.seq <= client.lastSentSeq) {
          continue;
        }
        client.ws.send(payload);
        client.lastSentSeq = ball.seq;
      }
    }
  }

  function broadcastChat(matchId, message) {
    const set = clientsByMatch.get(matchId);
    if (!set || set.size === 0) return;

    // Chat does not use ball seq and must not alter client.lastSentSeq.
    const payload = JSON.stringify({ type: 'chat', ...message });
    for (const client of set) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(payload);
      }
    }
  }

  function broadcastCommentary(matchId, { seq, text }) {
    const set = clientsByMatch.get(matchId);
    if (!set || set.size === 0) return;

    // Commentary updates must not alter client.lastSentSeq or pass through ball queue.
    const payload = JSON.stringify({ type: 'commentary', seq, text });
    for (const client of set) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(payload);
      }
    }
  }

  function getClientCount(matchId) {
    if (matchId !== undefined) {
      return clientsByMatch.get(matchId)?.size ?? 0;
    }
    let total = 0;
    for (const set of clientsByMatch.values()) {
      total += set.size;
    }
    return total;
  }

  function close() {
    clearInterval(heartbeat);
    server.off('upgrade', onUpgrade);
    for (const set of clientsByMatch.values()) {
      for (const client of [...set]) {
        client.ws.terminate();
      }
    }
    clientsByMatch.clear();
    return new Promise((resolve) => wss.close(resolve));
  }

  return {
    wss,
    broadcastBall,
    broadcastChat,
    broadcastCommentary,
    getClientCount,
    close,
  };
}
