// Shared survival rules, used by the snapshot job, the API and (mirrored) the UI.
export const RULES = {
  aliveLiquidity: 10_000, // USD across all pools
  aliveVolume: 1_000, // USD, last 24h
  deadLiquidity: 1_000, // below this the token is effectively untradeable
  zombieVolume: 100, // liquidity exists but almost nobody trades
  staleHours: 72, // no trade for this long = zombie
};

export const STATES = ['alive', 'struggling', 'zombie', 'dead'];

export function lastTradeHours(t, now = Date.now()) {
  const ts = Number(t.last_trade_timestamp);
  if (!ts) return null;
  return (now - ts * 1000) / 3_600_000;
}

// Classify one token from CoinGecko multi-token attributes.
export function classify(t, now = Date.now()) {
  const liq = Number(t.total_reserve_in_usd) || 0;
  const vol = Number(t.volume_usd?.h24) || 0;
  const idle = lastTradeHours(t, now);
  if (liq < RULES.deadLiquidity) return 'dead';
  if (vol < RULES.zombieVolume || (idle !== null && idle > RULES.staleHours)) return 'zombie';
  if (liq >= RULES.aliveLiquidity && vol >= RULES.aliveVolume) return 'alive';
  return 'struggling';
}

export function explain(state) {
  return {
    alive: `At least $${RULES.aliveLiquidity.toLocaleString('en-US')} liquidity and $${RULES.aliveVolume.toLocaleString('en-US')}+ traded in 24h.`,
    struggling: 'Still tradeable, but thin liquidity or low volume.',
    zombie: `Liquidity is left but almost nobody trades (under $${RULES.zombieVolume} in 24h, or no trade for ${RULES.staleHours}h+).`,
    dead: `Under $${RULES.deadLiquidity.toLocaleString('en-US')} liquidity left: effectively untradeable.`,
  }[state];
}
