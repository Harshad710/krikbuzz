import { useCallback, useEffect, useRef, useState } from 'react';
import { DEMO_MATCH_ID, fetchBallsSince, fetchChats, fetchDemoMatch } from '../api.js';

const HISTORY_WINDOW = 30;
const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 30_000;

function getWsUrl(matchId, since) {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
}

function getBackoffDelay(attempt) {
  const exp = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attempt);
  const jitter = Math.random() * 0.4 * exp;
  return Math.round(exp * 0.8 + jitter);
}

function sortNewestFirst(map) {
  return [...map.values()].sort((a, b) => b.seq - a.seq);
}

export function useMatchStream() {
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState('connecting'); // connecting | live | reconnecting | error
  const [overEvent, setOverEvent] = useState(0);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatLoading, setChatLoading] = useState(true);
  const [chatError, setChatError] = useState(null);
  const [retryToken, setRetryToken] = useState(0);

  const mountedRef = useRef(true);
  const matchRef = useRef(null);
  const ballsMapRef = useRef(new Map());
  const stateLastSeqRef = useRef(0);
  const lastSeenRef = useRef(0);
  const refetchingMatchRef = useRef(false);
  const fillingGapRef = useRef(false);

  const updateMatchFromServer = useCallback((fresh) => {
    if (!fresh || !mountedRef.current) return;
    matchRef.current = fresh;
    stateLastSeqRef.current = fresh.lastSeq ?? 0;
    setMatch(fresh);
  }, []);

  const refetchMatch = useCallback(async () => {
    if (refetchingMatchRef.current) return;
    refetchingMatchRef.current = true;
    try {
      const fresh = await fetchDemoMatch();
      if (fresh) {
        updateMatchFromServer(fresh);
      }
    } catch {
      // Keep current score; next ball or reconnect will retry.
    } finally {
      refetchingMatchRef.current = false;
    }
  }, [updateMatchFromServer]);

  const applyBall = useCallback(
    (ball) => {
      if (!ball || typeof ball.seq !== 'number') return;

      ballsMapRef.current.set(ball.seq, ball);
      if (ball.seq > lastSeenRef.current) {
        lastSeenRef.current = ball.seq;
      }

      if (ball.seq > stateLastSeqRef.current) {
        const current = matchRef.current;
        const prevLegal = current?.state?.legalBalls ?? 0;
        const nextLegal = ball.scoreAfter?.legalBalls ?? prevLegal;
        const overTransition =
          (current && (ball.innings !== current.innings || ball.cycle !== current.cycle)) ||
          (current && !current.state?.overStarted) ||
          (nextLegal > prevLegal && nextLegal % 6 === 0);

        if (current && (ball.innings !== current.innings || ball.cycle !== current.cycle)) {
          refetchMatch();
          setOverEvent((n) => n + 1);
        } else if (current && ball.scoreAfter) {
          const updated = {
            ...current,
            lastSeq: ball.seq,
            score: ball.scoreAfter,
            overs: ball.scoreAfter.overs,
            runRate: ball.scoreAfter.runRate,
            state: {
              ...current.state,
              runs: ball.scoreAfter.runs,
              wickets: ball.scoreAfter.wickets,
              legalBalls: ball.scoreAfter.legalBalls,
              striker: ball.striker,
              bowler: ball.bowler,
              overStarted: nextLegal % 6 !== 0,
            },
          };
          matchRef.current = updated;
          stateLastSeqRef.current = ball.seq;
          setMatch(updated);

          if (overTransition) {
            refetchMatch();
            setOverEvent((n) => n + 1);
          }
        }
      }
    },
    [refetchMatch]
  );

  const fillGap = useCallback(
    async (sinceSeq) => {
      if (fillingGapRef.current) return;
      fillingGapRef.current = true;
      try {
        const missed = await fetchBallsSince(DEMO_MATCH_ID, sinceSeq);
        if (!mountedRef.current) return;
        for (const ball of missed) {
          applyBall(ball);
        }
        setBalls(sortNewestFirst(ballsMapRef.current));
      } catch {
        // Next message or reconnect will try again.
      } finally {
        fillingGapRef.current = false;
      }
    },
    [applyBall]
  );

  const retry = useCallback(() => {
    setRetryToken((n) => n + 1);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let ws = null;
    let reconnectTimer = null;
    let attempt = 0;
    let closedByCleanup = false;

    function connect(since) {
      if (closedByCleanup || !mountedRef.current) return;
      ws = new WebSocket(getWsUrl(DEMO_MATCH_ID, since));

      ws.addEventListener('open', () => {
        if (closedByCleanup || !mountedRef.current) return;
        attempt = 0;
        setStatus('live');
        setError(null);
      });

      ws.addEventListener('message', (event) => {
        if (closedByCleanup || !mountedRef.current) return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        // Chat messages bypass the ball seq filter and never affect lastSeenSeq.
        if (msg.type === 'chat') {
          setChatMessages((prev) => {
            if (msg.id && prev.some((m) => m.id === msg.id)) return prev;
            return [...prev, msg].slice(-50);
          });
          return;
        }

        // Commentary updates patch the matching ball row without affecting lastSeenSeq.
        if (msg.type === 'commentary' && typeof msg.seq === 'number' && typeof msg.text === 'string') {
          const existing = ballsMapRef.current.get(msg.seq);
          if (existing) {
            ballsMapRef.current.set(msg.seq, { ...existing, commentary: msg.text });
            setBalls(sortNewestFirst(ballsMapRef.current));
          }
          return;
        }

        if (msg.type !== 'ball' || typeof msg.seq !== 'number') return;

        // Ignore already-seen or stale balls
        if (msg.seq <= lastSeenRef.current) return;

        const prevSeen = lastSeenRef.current;
        const hasGap = msg.seq > prevSeen + 1;

        applyBall(msg);
        setBalls(sortNewestFirst(ballsMapRef.current));

        if (hasGap) {
          fillGap(prevSeen);
        }
      });

      ws.addEventListener('close', () => {
        if (closedByCleanup || !mountedRef.current) return;
        setStatus('reconnecting');
        const delay = getBackoffDelay(attempt);
        attempt += 1;
        reconnectTimer = window.setTimeout(() => {
          connect(lastSeenRef.current);
        }, delay);
      });

      ws.addEventListener('error', () => {
        // Browser fires close right after error, which triggers reconnect.
      });
    }

    async function init() {
      setLoading(true);
      setError(null);
      setStatus('connecting');

      try {
        const initialMatch = await fetchDemoMatch();
        if (closedByCleanup || !mountedRef.current) return;

        if (!initialMatch) {
          matchRef.current = null;
          setMatch(null);
          setLoading(false);
          setStatus('error');
          setError('No demo match found.');
          return;
        }

        ballsMapRef.current = new Map();
        setBalls([]);
        updateMatchFromServer(initialMatch);

        const initialSince = Math.max(0, (initialMatch.lastSeq ?? 0) - HISTORY_WINDOW);
        lastSeenRef.current = initialSince;

        setChatLoading(true);
        setChatError(null);
        fetchChats(DEMO_MATCH_ID)
          .then((msgs) => {
            if (closedByCleanup || !mountedRef.current) return;
            setChatMessages(msgs);
            setChatLoading(false);
          })
          .catch((err) => {
            if (closedByCleanup || !mountedRef.current) return;
            setChatError(err.message || 'Unable to load chat.');
            setChatLoading(false);
          });

        setLoading(false);
        connect(initialSince);
      } catch (err) {
        if (closedByCleanup || !mountedRef.current) return;
        setLoading(false);
        setStatus('error');
        setError(err.message || 'Unable to load match data.');
      }
    }

    init();

    return () => {
      closedByCleanup = true;
      mountedRef.current = false;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (ws) {
        ws.close();
      }
    };
  }, [applyBall, fillGap, retryToken, updateMatchFromServer]);

  return {
    match,
    balls,
    loading,
    error,
    status,
    overEvent,
    chatMessages,
    chatLoading,
    chatError,
    retry,
  };
}
