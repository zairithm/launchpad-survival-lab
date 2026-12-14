// Builds public/data/snapshot.json (+ updates public/data/tracked.json).
//
// 1) Early-life survival curve. For each Solana launchpad DEX and each age (1h, 6h, 1d, 3d, 5d),
//    sample pools created at that age via CoinGecko's onchain megafilter, spread over several
//    1-hour windows, then look up each base token's *current* state (liquidity across all pools,
//    24h volume, last trade, graduation) via the multi-token endpoint.
//    We stop at 5 days on purpose: past ~6 days the megafilter index no longer lists most inactive
//    pools, so older cohorts pulled from it would be biased towards survivors.
// 2) Forward cohort tracking. Each run stores a sample of mints launched ~1 day earlier, and
//    re-checks every stored cohort, so true 7/14/30-day survival builds up over time without bias.
// 3) Onchain check. Survivors' mint accounts are read directly from Solana RPC.
//
// Usage: npm run snapshot   (needs COINGECKO_API_KEY in .env)
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { cg, tokensMulti } from '../lib/cg.js';
import { classify, STATES, RULES } from '../lib/survival.js';
import { mintAccounts } from '../lib/solana.js';

const AGES = [
  { hours: 1, label: '1h' },
  { hours: 6, label: '6h' },
  { hours: 24, label: '1d' },
  { hours: 72, label: '3d' },
  { hours: 120, label: '5d' },
];
const WINDOW_OFFSETS = [0, 6, 12, 18]; // hour offsets inside each age's 24h band (1h windows)
const PAGES_PER_WINDOW = Number(process.env.PAGES_PER_WINDOW || 4); // 20 pools/page
const TRACK_SAMPLE = 120; // mints stored per launchpad per launch day
const TRACK_MAX_AGE_DAYS = 45;
const CONCURRENCY = 6;

// Launchpad DEX ids on CoinGecko's Solana network.
const LAUNCHPADS = [
  { key: 'pump-fun', label: 'Pump.fun' },
  { key: 'letsbonk-fun', label: 'letsbonk.fun' },
  { key: 'raydium-launchlab', label: 'Raydium LaunchLab' },
  { key: 'meteora-dbc', label: 'Meteora DBC' },
  { key: 'bags-fm', label: 'Bags.fm' },
  { key: 'boop-fun', label: 'Boop.fun' },
  { key: 'heaven', label: 'Heaven' },
  { key: 'moonshot', label: 'Moonshot' },
  { key: 'moonit', label: 'Moonit' },
];
const MIN_SAMPLE = 20; // cohorts smaller than this are shown greyed out / skipped in rankings

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);

async function pool(items, fn, n = CONCURRENCY) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

async function windowPools(dexId, hourMin) {
  const rows = [];
  for (let page = 1; page <= PAGES_PER_WINDOW; page++) {
    const j = await cg('/onchain/pools/megafilter', {
      networks: 'solana', dexes: dexId, sort: 'pool_created_at_desc',
      pool_created_hour_min: hourMin, pool_created_hour_max: hourMin + 1, page,
    });
    const d = j.data || [];
    for (const p of d) {
      const base = p.relationships?.base_token?.data?.id?.replace(/^solana_/, '');
      if (base) rows.push({ base, created: p.attributes.pool_created_at });
    }
    if (d.length < 20) break;
  }
  return rows;
}

async function main() {
  const now = Date.now();
  const tokenState = new Map(); // mint -> facts

  async function lookup(mints) {
    const fresh = [...new Set(mints)].filter((m) => !tokenState.has(m));
    const found = await tokensMulti(fresh);
    for (const t of found) {
      tokenState.set(t.address, {
        mint: t.address, name: t.name, symbol: t.symbol, image: t.image_url,
        liquidity: Number(t.total_reserve_in_usd) || 0,
        volume24h: Number(t.volume_usd?.h24) || 0,
        fdv: Number(t.fdv_usd) || 0,
        lastTrade: Number(t.last_trade_timestamp) || null,
        graduated: t.launchpad_details ? !!t.launchpad_details.completed : null,
        state: classify(t, now),
      });
    }
    // Mints CoinGecko no longer returns have no live pool left: count them as dead.
    for (const m of fresh) if (!tokenState.has(m)) tokenState.set(m, { mint: m, state: 'dead', missing: true, liquidity: 0, volume24h: 0 });
  }

  function summarize(mints) {
    const counts = Object.fromEntries(STATES.map((s) => [s, 0]));
    let grad = 0, gradKnown = 0;
    for (const m of mints) {
      const t = tokenState.get(m);
      counts[t.state]++;
      if (t.graduated != null) { gradKnown++; if (t.graduated) grad++; }
    }
    const n = mints.length;
    return {
      sample: n, counts,
      survival: pct(counts.alive, n),
      tradeable: pct(counts.alive + counts.struggling, n),
      graduation: pct(grad, gradKnown),
    };
  }

  // ---- 1) early-life curve ----
  const tasks = [];
  for (const lp of LAUNCHPADS) for (const age of AGES) for (const off of WINDOW_OFFSETS) {
    // for the 1h age use the first hours only (offsets would shift it to other ages)
    const hourMin = Math.round(age.hours === 1 ? 1 + off / 6 : age.hours === 6 ? 6 + off / 6 : age.hours + off);
    if (!tasks.some((t) => t.lp === lp.key && t.hourMin === hourMin)) tasks.push({ lp: lp.key, age: age.hours, hourMin });
  }
  log(`megafilter windows: ${tasks.length}`);
  const pulled = await pool(tasks, async (t) => ({ ...t, rows: await windowPools(t.lp, t.hourMin).catch((e) => { log('window failed', t.lp, t.hourMin, e.message.slice(0, 80)); return []; }) }));

  const cohortMints = new Map(); // `${lp}|${age}` -> Set
  for (const p of pulled) {
    const k = `${p.lp}|${p.age}`;
    if (!cohortMints.has(k)) cohortMints.set(k, new Set());
    for (const r of p.rows) cohortMints.get(k).add(r.base);
  }
  const allMints = [...new Set([...cohortMints.values()].flatMap((s) => [...s]))];
  log(`unique mints: ${allMints.length}`);
  await lookup(allMints);

  const launchpads = LAUNCHPADS.map((lp) => ({
    key: lp.key, label: lp.label,
    cohorts: AGES.map((a) => ({ hours: a.hours, label: a.label, ...summarize([...(cohortMints.get(`${lp.key}|${a.hours}`) || [])]) })),
  })).filter((lp) => lp.cohorts.some((c) => c.sample >= MIN_SAMPLE));
  for (const lp of launchpads) log(lp.label, lp.cohorts.map((c) => `${c.label}:${c.survival}%/n${c.sample}`).join(' '));

  // ---- 2) forward cohort tracking ----
  let tracked = { cohorts: [] };
  try { tracked = JSON.parse(await readFile('public/data/tracked.json', 'utf8')); } catch {}
  const launchDay = new Date(now - 24 * 3_600_000).toISOString().slice(0, 10);
  for (const lp of LAUNCHPADS) {
    if (tracked.cohorts.some((c) => c.launchpad === lp.key && c.launchDay === launchDay)) continue;
    const mints = [...(cohortMints.get(`${lp.key}|24`) || [])].slice(0, TRACK_SAMPLE);
    if (mints.length >= MIN_SAMPLE) tracked.cohorts.push({ launchpad: lp.key, label: lp.label, launchDay, mints, checks: [] });
  }
  tracked.cohorts = tracked.cohorts.filter((c) => (now - Date.parse(c.launchDay)) / 86_400_000 <= TRACK_MAX_AGE_DAYS);
  await lookup(tracked.cohorts.flatMap((c) => c.mints));
  for (const c of tracked.cohorts) {
    const ageDays = Math.round(((now - Date.parse(c.launchDay)) / 86_400_000) * 10) / 10;
    const s = summarize(c.mints);
    c.checks = c.checks.filter((x) => x.at.slice(0, 10) !== new Date(now).toISOString().slice(0, 10));
    c.checks.push({ at: new Date(now).toISOString(), ageDays, survival: s.survival, tradeable: s.tradeable, counts: s.counts });
  }
  log(`tracked cohorts: ${tracked.cohorts.length}`);

  // ---- 3) onchain check for survivors of the oldest curve cohort ----
  const oldest = AGES.at(-1).hours;
  const survivors = [];
  for (const lp of launchpads) {
    for (const m of cohortMints.get(`${lp.key}|${oldest}`) || []) {
      const t = tokenState.get(m);
      if (t.state === 'alive' || t.state === 'struggling') survivors.push({ ...t, launchpad: lp.label });
    }
  }
  try {
    const accs = await mintAccounts(survivors.map((s) => s.mint));
    for (const s of survivors) {
      const a = accs.get(s.mint);
      if (a) Object.assign(s, { mintAuthority: a.mintAuthority, freezeAuthority: a.freezeAuthority, program: a.program });
    }
    log(`onchain checked ${accs.size}/${survivors.length} survivors`);
  } catch (e) {
    log('RPC check failed (continuing):', e.message);
  }
  survivors.sort((a, b) => b.liquidity - a.liquidity);

  const snapshot = {
    generatedAt: new Date(now).toISOString(),
    rules: RULES,
    ages: AGES,
    sampled: allMints.length,
    launchpads,
    survivors: survivors.slice(0, 40),
    tracked: tracked.cohorts.map(({ mints, ...c }) => ({ ...c, sample: mints.length })),
    source: 'CoinGecko API (onchain megafilter + multi-token) and Solana mainnet RPC',
  };
  await mkdir('public/data/history', { recursive: true });
  const body = JSON.stringify(snapshot);
  await writeFile('public/data/snapshot.json', body);
  await writeFile(`public/data/history/${snapshot.generatedAt.slice(0, 13).replace('T', '_')}.json`, body);
  await writeFile('public/data/tracked.json', JSON.stringify(tracked));
  log(`wrote snapshot (${(body.length / 1024).toFixed(0)} KB)`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
