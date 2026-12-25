const rawBaseUrl = process.argv[2] || 'http://localhost:3000';
const CLIENT_COUNT = 50;
const MATCH_ID = process.env.MATCH_ID || 'demo';
const TARGET_BALLS = Number(process.env.TARGET_BALLS || 6);
const RECONNECT_AFTER_BALLS = 2;
const RECONNECT_PAUSE_MS = 3200;
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS || 45_000);

function toWsBase(urlStr) {
  const url = new URL(urlStr);
  if (url.protocol === 'http:') url.protocol = 'ws:';
  else if (url.protocol === 'https:') url.protocol = 'wss:';
  return url.origin;
}

const wsBase = toWsBase(rawBaseUrl);

const stats = Array.from({ length: CLIENT_COUNT }, (_, id) => ({
  id,
  seqs: [],
  seen: new Set(),
  lastSeq: null,
  gaps: 0,
  duplicates: 0,
  outOfOrder: 0,
  errors: 0,
  connected: false,
  socket: null,
}));

// Live arrival times by seq across non-reconnecting clients (and live balls)
const arrivalsBySeq = new Map();
let maxSentAtDelayMs = 0;
let reconnectStarted = false;
let reconnectDone = false;
let reconnectedAtSeq = null;
let finished = false;

function recordMessage(client, data, isReconnectPhase) {
  const receivedAt = Date.now();
  let msg;
  try {
    msg = JSON.parse(data);
  } catch {
    client.errors += 1;
    return;
  }

  if (msg.type !== 'ball' || typeof msg.seq !== 'number') return;

  if (typeof msg.sentAt === 'number') {
    const delay = receivedAt - msg.sentAt;
    if (delay > maxSentAtDelayMs) {
      maxSentAtDelayMs = delay;
    }
  }

  if (client.seen.has(msg.seq)) {
    client.duplicates += 1;
  } else {
    client.seen.add(msg.seq);
  }

  if (client.lastSeq !== null) {
    if (msg.seq < client.lastSeq) {
      client.outOfOrder += 1;
    } else if (msg.seq > client.lastSeq + 1) {
      client.gaps += msg.seq - client.lastSeq - 1;
    }
  }

  client.lastSeq = client.lastSeq === null ? msg.seq : Math.max(client.lastSeq, msg.seq);
  client.seqs.push(msg.seq);

  if (!isReconnectPhase) {
    let times = arrivalsBySeq.get(msg.seq);
    if (!times) {
      times = [];
      arrivalsBySeq.set(msg.seq, times);
    }
    times.push(receivedAt);
  }
}

function connectClient(client, since = null, isReconnect = false) {
  const query = new URLSearchParams({ matchId: MATCH_ID });
  if (since !== null) query.set('since', String(since));
  const ws = new WebSocket(`${wsBase}/ws?${query.toString()}`);
  client.socket = ws;

  ws.addEventListener('open', () => {
    client.connected = true;
    if (isReconnect) reconnectDone = true;
  });

  ws.addEventListener('message', (event) => {
    recordMessage(client, String(event.data), isReconnect);

    if (
      client.id === 0 &&
      !reconnectStarted &&
      client.seqs.length >= RECONNECT_AFTER_BALLS
    ) {
      reconnectStarted = true;
      reconnectedAtSeq = client.lastSeq;
      ws.close();
      setTimeout(() => {
        if (!finished) {
          connectClient(client, reconnectedAtSeq, true);
        }
      }, RECONNECT_PAUSE_MS);
    }

    checkDone();
  });

  ws.addEventListener('error', () => {
    client.errors += 1;
  });

  ws.addEventListener('close', (event) => {
    if (!finished && !(client.id === 0 && reconnectStarted && !reconnectDone)) {
      if (event.code !== 1000) {
        client.errors += 1;
      }
    }
  });
}

function closeAll() {
  for (const client of stats) {
    try {
      client.socket?.close(1000, 'done');
    } catch {
      // ignore close errors
    }
  }
}

function summarizeAndExit(timedOut = false) {
  if (finished) return;
  finished = true;
  clearTimeout(timeoutTimer);
  closeAll();

  let totalGaps = 0;
  let totalDuplicates = 0;
  let totalOutOfOrder = 0;
  let totalErrors = 0;
  let connectedCount = 0;
  let completedCount = 0;

  for (const client of stats) {
    if (client.connected) connectedCount += 1;
    if (client.seqs.length >= TARGET_BALLS) completedCount += 1;
    totalGaps += client.gaps;
    totalDuplicates += client.duplicates;
    totalOutOfOrder += client.outOfOrder;
    totalErrors += client.errors;
  }

  let maxSpreadMs = 0;
  const spreadLines = [];
  for (const [seq, times] of [...arrivalsBySeq.entries()].sort((a, b) => a[0] - b[0])) {
    const spread = Math.max(...times) - Math.min(...times);
    if (spread > maxSpreadMs) maxSpreadMs = spread;
    spreadLines.push(`  seq ${seq}: ${spread} ms (${times.length} clients)`);
  }

  const client0 = stats[0];
  console.log(`Load test (${CLIENT_COUNT} clients) -> ${wsBase}/ws?matchId=${MATCH_ID}`);
  console.log(`Connected: ${connectedCount}/${CLIENT_COUNT}, Completed (>=${TARGET_BALLS} balls): ${completedCount}/${CLIENT_COUNT}`);
  console.log(`Gaps: ${totalGaps}, Duplicates: ${totalDuplicates}, Out-of-order: ${totalOutOfOrder}, Errors: ${totalErrors}`);
  console.log(`Client 0 reconnect since=${reconnectedAtSeq}: done=${reconnectDone}, seqs=[${client0.seqs.join(', ')}]`);
  console.log(`Max sentAt delay: ${maxSentAtDelayMs} ms`);
  console.log(`Max first-to-last spread: ${maxSpreadMs} ms`);
  for (const line of spreadLines) console.log(line);

  const failed =
    timedOut ||
    connectedCount !== CLIENT_COUNT ||
    completedCount !== CLIENT_COUNT ||
    !reconnectDone ||
    totalGaps > 0 ||
    totalDuplicates > 0 ||
    totalOutOfOrder > 0 ||
    totalErrors > 0;

  if (timedOut) {
    console.error(`Timed out after ${TIMEOUT_MS} ms`);
  }
  process.exit(failed ? 1 : 0);
}

function checkDone() {
  if (!reconnectDone) return;
  if (stats.every((c) => c.seqs.length >= TARGET_BALLS)) {
    summarizeAndExit(false);
  }
}

const timeoutTimer = setTimeout(() => summarizeAndExit(true), TIMEOUT_MS);

for (const client of stats) {
  connectClient(client);
}
