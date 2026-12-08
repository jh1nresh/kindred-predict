"use client";

import { useSyncExternalStore } from "react";
import {
  COINBASE_WS_URL,
  KRAKEN_WS_URL,
  appendLiveTick,
  parseCoinbaseTickerMessage,
  parseKrakenTickerMessage,
  type LiveAssetSymbol,
  type LiveAssetTick,
  type LiveSpotPriceMap,
  type ParsedWsTick,
} from "./live-price-stream";

type Listener = () => void;

const FLUSH_INTERVAL_MS = 250;

class LiveSpotStore {
  private map: LiveSpotPriceMap = {};
  private cbConnected = false;
  private krConnected = false;
  private globalListeners = new Set<Listener>();
  private symbolListeners = new Map<LiveAssetSymbol, Set<Listener>>();
  private dirtySymbols = new Set<LiveAssetSymbol>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  private started = false;
  private cbSocket: WebSocket | null = null;
  private krSocket: WebSocket | null = null;
  private cbRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private krRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private cbAttempt = 0;
  private krAttempt = 0;

  private totalSubscribers(): number {
    let n = this.globalListeners.size;
    for (const set of this.symbolListeners.values()) n += set.size;
    return n;
  }

  private ensureStarted() {
    if (this.started) return;
    if (typeof window === "undefined" || typeof WebSocket === "undefined") return;
    this.started = true;
    this.connectCoinbase();
    this.connectKraken();
  }

  private maybeStop() {
    if (!this.started || this.totalSubscribers() > 0) return;
    this.started = false;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.cbRetryTimer) {
      clearTimeout(this.cbRetryTimer);
      this.cbRetryTimer = null;
    }
    if (this.krRetryTimer) {
      clearTimeout(this.krRetryTimer);
      this.krRetryTimer = null;
    }
    this.cbSocket?.close();
    this.krSocket?.close();
    this.cbSocket = null;
    this.krSocket = null;
    this.cbConnected = false;
    this.krConnected = false;
  }

  private scheduleFlush(symbol?: LiveAssetSymbol) {
    if (symbol) this.dirtySymbols.add(symbol);
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      const dirty = Array.from(this.dirtySymbols);
      this.dirtySymbols.clear();
      for (const listener of this.globalListeners) {
        listener();
      }
      for (const sym of dirty) {
        const listeners = this.symbolListeners.get(sym);
        if (!listeners) continue;
        for (const listener of listeners) {
          listener();
        }
      }
    }, FLUSH_INTERVAL_MS);
  }

  private ingestTick(tick: ParsedWsTick) {
    const next = appendLiveTick(this.map, tick);
    if (next === this.map) return;
    this.map = next;
    this.scheduleFlush(tick.symbol);
  }

  private connectCoinbase() {
    if (!this.started) return;
    try {
      const ws = new WebSocket(COINBASE_WS_URL);
      this.cbSocket = ws;

      ws.onopen = () => {
        if (!this.started) {
          ws.close();
          return;
        }
        this.cbAttempt = 0;
        this.cbConnected = true;
        this.scheduleFlush();
        ws.send(
          JSON.stringify({
            type: "subscribe",
            product_ids: ["BTC-USD", "ETH-USD", "SOL-USD"],
            channels: ["ticker"],
          })
        );
      };

      ws.onmessage = (event) => {
        if (!this.started || typeof event.data !== "string") return;
        const tick = parseCoinbaseTickerMessage(event.data);
        if (tick) this.ingestTick(tick);
      };

      ws.onerror = () => {
        ws.close();
      };

      ws.onclose = () => {
        this.cbConnected = false;
        this.scheduleFlush();
        if (!this.started) return;
        this.cbAttempt += 1;
        const delayMs = Math.min(
          15_000,
          1_500 * Math.pow(1.6, Math.min(this.cbAttempt, 5))
        );
        this.cbRetryTimer = setTimeout(() => this.connectCoinbase(), delayMs);
      };
    } catch {
      this.cbConnected = false;
    }
  }

  private connectKraken() {
    if (!this.started) return;
    try {
      const ws = new WebSocket(KRAKEN_WS_URL);
      this.krSocket = ws;

      ws.onopen = () => {
        if (!this.started) {
          ws.close();
          return;
        }
        this.krAttempt = 0;
        this.krConnected = true;
        this.scheduleFlush();
        ws.send(
          JSON.stringify({
            method: "subscribe",
            params: {
              channel: "ticker",
              symbol: ["PAXG/USD", "BTC/USD", "ETH/USD", "SOL/USD"],
            },
          })
        );
      };

      ws.onmessage = (event) => {
        if (!this.started || typeof event.data !== "string") return;
        const ticks = parseKrakenTickerMessage(event.data);
        for (const tick of ticks) {
          this.ingestTick(tick);
        }
      };

      ws.onerror = () => {
        ws.close();
      };

      ws.onclose = () => {
        this.krConnected = false;
        this.scheduleFlush();
        if (!this.started) return;
        this.krAttempt += 1;
        const delayMs = Math.min(
          15_000,
          2_000 * Math.pow(1.6, Math.min(this.krAttempt, 5))
        );
        this.krRetryTimer = setTimeout(() => this.connectKraken(), delayMs);
      };
    } catch {
      this.krConnected = false;
    }
  }

  subscribeAll = (listener: Listener): (() => void) => {
    this.globalListeners.add(listener);
    this.ensureStarted();
    return () => {
      this.globalListeners.delete(listener);
      this.maybeStop();
    };
  };

  subscribeSymbol(symbol: LiveAssetSymbol, listener: Listener): () => void {
    let set = this.symbolListeners.get(symbol);
    if (!set) {
      set = new Set();
      this.symbolListeners.set(symbol, set);
    }
    set.add(listener);
    this.ensureStarted();
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) this.symbolListeners.delete(symbol);
      this.maybeStop();
    };
  }

  getMap = (): LiveSpotPriceMap => this.map;
  getConnected = (): boolean => this.cbConnected || this.krConnected;
  getTick = (symbol: LiveAssetSymbol): LiveAssetTick | undefined =>
    this.map[symbol];
}

const EMPTY_MAP: LiveSpotPriceMap = {};
const store = new LiveSpotStore();

export function useLiveSpotMap(): LiveSpotPriceMap {
  return useSyncExternalStore(
    store.subscribeAll,
    store.getMap,
    () => EMPTY_MAP
  );
}

export function useLiveWsConnected(): boolean {
  return useSyncExternalStore(
    store.subscribeAll,
    store.getConnected,
    () => false
  );
}

export function useLiveSpotTick(
  symbol: LiveAssetSymbol | null | undefined
): LiveAssetTick | undefined {
  return useSyncExternalStore(
    (listener) =>
      symbol ? store.subscribeSymbol(symbol, listener) : () => undefined,
    () => (symbol ? store.getTick(symbol) : undefined),
    () => undefined
  );
}
