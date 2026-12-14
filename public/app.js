const COLORS = ['#8bd450', '#5cc8e8', '#e8c547', '#ef7d5a', '#a98bd6', '#e86fa8'];
const STATES = ['alive', 'struggling', 'zombie', 'dead'];
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = (n) => n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}k` : `$${(n || 0).toFixed(0)}`;
const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const solscan = (a) => `https://solscan.io/token/${a}`;

let snap;
let metric = 'tradeable';
const val = (c, m) => m === 'notDead' ? (c.sample ? Math.round((1000 * (c.sample - c.counts.dead)) / c.sample) / 10 : null) : c[m];

async function load() {
  snap = await fetch('data/snapshot.json', { cache: 'no-cache' }).then((r) => r.json());
  $('#generated').textContent = `snapshot ${new Date(snap.generatedAt).toUTCString()}`;
  renderHero();
  renderChart();
  renderBars();
  renderSurvivors();
  renderTracked();
}

const lastAge = () => snap.ages.at(-1);
const firstAge = () => snap.ages[0];

function totals(hours) {
  const t = { sample: 0, alive: 0, tradeable: 0, dead: 0 };
  for (const lp of snap.launchpads) {
    const c = lp.cohorts.find((x) => x.hours === hours);
    if (!c) continue;
    t.sample += c.sample;
    t.alive += c.counts.alive;
    t.dead += c.counts.dead;
    t.tradeable += c.counts.alive + c.counts.struggling;
  }
  return t;
}

function renderHero() {
  const last = lastAge();
  const peakAge = snap.ages[1] || firstAge();
  const tl = totals(last.hours), tp = totals(peakAge.hours);
  const rate = (t) => (t.sample ? Math.round((1000 * t.tradeable) / t.sample) / 10 : 0);
  const lastRate = rate(tl), peakRate = rate(tp);
  const per100 = Math.round(lastRate);
  $('#headline').innerHTML = `Of 100 Solana launchpad tokens, <span class="num">${lastRate < 1 ? '&lt;1' : per100}</span> can still be traded ${last.hours / 24} days after launch.`;
  const ranked = snap.launchpads
    .map((lp) => ({ lp, c: lp.cohorts.find((x) => x.hours === peakAge.hours) }))
    .filter((x) => x.c && x.c.sample >= 20)
    .sort((a, b) => b.c.tradeable - a.c.tradeable);
  const deadPct = tl.sample ? Math.round((100 * tl.dead) / tl.sample) : 0;
  $('#subhead').textContent = `At ${peakAge.label} old, ${peakRate}% are still tradeable. By day ${last.hours / 24} it's ${lastRate}%, and ${deadPct}% have under $1k of liquidity left.` +
    (ranked.length > 1 ? ` Early on, ${ranked[0].lp.label} launches hold up best (${ranked[0].c.tradeable}% tradeable at ${peakAge.label}), ${ranked.at(-1).lp.label} worst (${ranked.at(-1).c.tradeable}%).` : '');
  $('#stats').innerHTML = [
    [snap.sampled.toLocaleString('en-US'), 'launches sampled'],
    [snap.launchpads.length, 'launchpads compared'],
    [`${peakRate}%`, `tradeable at ${peakAge.label}`],
    [`${lastRate}%`, `tradeable at ${last.label}`],
  ].map(([b, s]) => `<div class="stat"><b>${b}</b><span>${s}</span></div>`).join('');
}

function renderChart() {
  const W = 900, H = 340, L = 44, R = 20, T = 16, B = 34;
  const hs = snap.ages.map((a) => a.hours);
  const x = (h) => L + ((Math.log(h) - Math.log(hs[0])) / (Math.log(hs.at(-1)) - Math.log(hs[0]))) * (W - L - R);
  const vals = snap.launchpads.flatMap((lp) => lp.cohorts.map((c) => val(c, metric) ?? 0));
  const max = Math.max(10, Math.ceil(Math.max(...vals) / 10) * 10);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Survival curves by launchpad">`;
  for (let g = 0; g <= max; g += max / 5) {
    svg += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(g)}" y2="${y(g)}"/><text x="${L - 8}" y="${y(g) + 4}" text-anchor="end">${Math.round(g)}%</text>`;
  }
  for (const a of snap.ages) svg += `<text x="${x(a.hours)}" y="${H - 10}" text-anchor="middle">${a.label}</text>`;
  snap.launchpads.forEach((lp, i) => {
    const pts = lp.cohorts.filter((c) => val(c, metric) !== null && c.sample >= 20);
    if (!pts.length) return;
    const col = COLORS[i % COLORS.length];
    svg += `<polyline fill="none" stroke="${col}" stroke-width="2.5" points="${pts.map((c) => `${x(c.hours)},${y(val(c, metric))}`).join(' ')}"/>`;
    for (const c of pts) svg += `<circle cx="${x(c.hours)}" cy="${y(val(c, metric))}" r="4" fill="${col}"><title>${esc(lp.label)} · ${c.label}: ${val(c, metric)}% (n=${c.sample})</title></circle>`;
  });
  $('#chart').innerHTML = svg + '</svg>';
  $('#legend').innerHTML = snap.launchpads.map((lp, i) => lp.cohorts.every((c) => c.sample < 20 || val(c, metric) === null) ? '' : `<span><i style="background:${COLORS[i % COLORS.length]}"></i>${esc(lp.label)}</span>`).join('');
}

function renderBars() {
  $('#bars').innerHTML = snap.launchpads.map((lp) => `
    <div class="lp"><h3>${esc(lp.label)} <span class="muted">(${esc(lp.key)})</span></h3>
    ${lp.cohorts.map((c) => {
      const n = c.sample || 1;
      if (c.sample < 20) return `<div class="barrow"><span>${c.label}</span><div class="muted" style="font-size:12px">too few launches sampled (n=${c.sample})</div><span></span></div>`;
      return `<div class="barrow"><span>${c.label}</span><div class="bar">${STATES.map((s) => `<span class="${s}" style="width:${(100 * c.counts[s]) / n}%" title="${s}: ${c.counts[s]} of ${c.sample}"></span>`).join('')}</div><span>n=${c.sample}</span></div>`;
    }).join('')}</div>`).join('');
}

function renderSurvivors() {
  const rows = snap.survivors || [];
  $('#survivorsTitle').textContent = `The ${lastAge().label} survivors`;
  const auth = (v) => v === undefined ? '<span class="muted">n/a</span>' : v ? `<span class="warn" title="${esc(v)}">live</span>` : '<span class="ok">revoked</span>';
  $('#survivors').innerHTML = rows.length ? `<tr><th>Token</th><th>Launchpad</th><th>Liquidity</th><th>24h volume</th><th>FDV</th><th>Mint auth.</th><th>Freeze auth.</th><th>Mint</th></tr>` +
    rows.slice(0, 25).map((t) => `<tr><td><span class="chip ${t.state}">${t.state}</span> ${t.image ? `<img src="${esc(t.image)}" alt="" loading="lazy">` : ''}${esc(t.symbol)}</td><td>${esc(t.launchpad)}</td><td>${usd(t.liquidity)}</td><td>${usd(t.volume24h)}</td><td>${usd(t.fdv)}</td><td>${auth(t.mintAuthority)}</td><td>${auth(t.freezeAuthority)}</td><td class="mono"><a href="${solscan(t.mint)}" target="_blank" rel="noopener">${short(t.mint)}</a></td></tr>`).join('')
    : '<tr><td class="muted">No survivors in this snapshot.</td></tr>';
}

function renderTracked() {
  const rows = (snap.tracked || []).slice().sort((a, b) => b.launchDay.localeCompare(a.launchDay) || a.label.localeCompare(b.label));
  if (!rows.length) { $('#tracked').innerHTML = '<tr><td class="muted">First cohorts are being recorded.</td></tr>'; return; }
  $('#tracked').innerHTML = `<tr><th>Launch day</th><th>Launchpad</th><th>Tokens</th><th>Age now</th><th>Alive now</th><th>Tradeable now</th><th>Tradeable at each check</th></tr>` +
    rows.map((c) => {
      const last = c.checks.at(-1);
      return `<tr><td class="mono">${esc(c.launchDay)}</td><td>${esc(c.label)}</td><td>${c.sample}</td><td>${last.ageDays}d</td><td>${last.survival}%</td><td>${last.tradeable}%</td><td class="mono">${c.checks.map((k) => `${k.ageDays}d: ${k.tradeable}%`).join(' → ')}</td></tr>`;
    }).join('');
}

$('#metricToggle').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  metric = b.dataset.m;
  document.querySelectorAll('#metricToggle button').forEach((x) => x.classList.toggle('on', x === b));
  renderChart();
});

// --- live token check ---
$('#checkForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const mint = $('#mintInput').value.trim();
  const out = $('#checkOut');
  out.innerHTML = '<p class="muted">Checking CoinGecko and Solana…</p>';
  try {
    const r = await fetch(`/api/check?mint=${encodeURIComponent(mint)}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Request failed');
    const auth = (v) => v ? `<b class="warn">live</b>` : `<b class="ok">revoked</b>`;
    const lpd = d.launchpad;
    out.innerHTML = `<div class="verdict">
      <div>${d.image ? `<img src="${esc(d.image)}" alt="" width="28" height="28" style="border-radius:50%;vertical-align:middle;margin-right:8px">` : ''}<span class="big">${esc(d.symbol || short(mint))}</span> <span class="chip ${d.state}">${d.state}</span></div>
      <p class="muted">${esc(d.why)}</p>
      ${d.found ? `<div class="grid2">
        <div>Liquidity (all pools)<b>${usd(d.liquidity)}</b></div>
        <div>24h volume<b>${usd(d.volume24h)}</b></div>
        <div>FDV<b>${usd(d.fdv)}</b></div>
        <div>Last trade<b>${d.lastTradeHours == null ? 'n/a' : d.lastTradeHours < 1 ? '< 1h ago' : `${Math.round(d.lastTradeHours)}h ago`}</b></div>
        <div>Launchpad<b>${lpd ? (lpd.completed ? 'graduated' : `bonding ${Math.round(lpd.graduation_percentage || 0)}%`) : 'n/a'}</b></div>
        <div>Holders<b>${d.holders?.count?.toLocaleString('en-US') ?? 'n/a'}</b></div>
        <div>Top 10 hold<b>${d.holders?.distribution_percentage?.top_10 ? `${Number(d.holders.distribution_percentage.top_10).toFixed(1)}%` : 'n/a'}</b></div>
        <div>GT score<b>${d.gtScore != null ? Math.round(d.gtScore) : 'n/a'}</b></div>
      </div>` : ''}
      ${d.onchain ? `<div class="grid2"><div>Mint authority (onchain)${auth(d.onchain.mintAuthority)}</div><div>Freeze authority (onchain)${auth(d.onchain.freezeAuthority)}</div><div>Program<b>${esc(d.onchain.program)}</b></div></div>` : ''}
      ${d.pools?.length ? `<div class="tablewrap" style="margin-top:12px"><table><tr><th>Top pools</th><th>DEX</th><th>Liquidity</th><th>24h vol</th></tr>${d.pools.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.dex)}</td><td>${usd(p.liquidity)}</td><td>${usd(p.volume24h)}</td></tr>`).join('')}</table></div>` : ''}
      <p class="attr">Data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">CoinGecko</a> · mint account via Solana RPC · <a href="${solscan(mint)}" target="_blank" rel="noopener">Solscan</a></p>
    </div>`;
  } catch (err) {
    out.innerHTML = `<p class="err">${esc(err.message)}</p>`;
  }
});

// --- wallet bag scan ---
async function scanWallet(address) {
  const out = $('#bagOut');
  out.innerHTML = '<p class="muted">Reading token accounts from Solana and states from CoinGecko…</p>';
  try {
    const r = await fetch(`/api/wallet?address=${encodeURIComponent(address)}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Request failed');
    const counts = Object.fromEntries(STATES.map((s) => [s, d.rows.filter((x) => x.state === s).length]));
    const n = d.rows.length || 1;
    const aliveRate = Math.round((100 * counts.alive) / n);
    out.innerHTML = `<div class="verdict">
      <div class="big">${aliveRate}% of your ${d.rows.length} tokens are alive</div>
      <div class="bar" style="margin:12px 0">${STATES.map((s) => `<span class="${s}" style="width:${(100 * counts[s]) / n}%" title="${s}: ${counts[s]}"></span>`).join('')}</div>
      <p class="muted">${STATES.map((s) => `<span class="chip ${s}">${s}</span> ${counts[s]}`).join(' &nbsp; ')}</p>
      <div class="tablewrap"><table><tr><th>Token</th><th>State</th><th>Value</th><th>Liquidity</th><th>24h vol</th><th>Mint</th></tr>
      ${d.rows.slice(0, 60).map((t) => `<tr><td>${t.image ? `<img src="${esc(t.image)}" alt="" loading="lazy">` : ''}${esc(t.symbol || 'unknown')}</td><td><span class="chip ${t.state}">${t.state}</span></td><td>${usd(t.valueUsd)}</td><td>${usd(t.liquidity)}</td><td>${usd(t.volume24h || 0)}</td><td class="mono"><a href="${solscan(t.mint)}" target="_blank" rel="noopener">${short(t.mint)}</a></td></tr>`).join('')}
      </table></div>
      <p class="attr">Holdings: Solana RPC · prices and liquidity: <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">CoinGecko</a></p>
    </div>`;
  } catch (err) {
    out.innerHTML = `<p class="err">${esc(err.message)}</p>`;
  }
}

$('#walletForm').addEventListener('submit', (e) => {
  e.preventDefault();
  scanWallet($('#walletInput').value.trim());
});

$('#connectBtn').addEventListener('click', async () => {
  const provider = window.phantom?.solana || window.solflare || window.backpack?.solana || window.solana;
  if (!provider) {
    $('#bagOut').innerHTML = '<p class="err">No Solana wallet extension found (Phantom, Solflare or Backpack). Paste an address instead.</p>';
    return;
  }
  try {
    const resp = await provider.connect();
    const pk = (resp?.publicKey || provider.publicKey).toString();
    $('#walletInput').value = pk;
    $('#connectBtn').textContent = `Connected ${short(pk)}`;
    scanWallet(pk);
  } catch (err) {
    $('#bagOut').innerHTML = `<p class="err">${esc(err.message || 'Wallet connection was rejected')}</p>`;
  }
});

// Shareable links: ?mint=<address> runs the token check, ?wallet=<address> scans a wallet.
const qp = new URLSearchParams(location.search);
if (qp.get('mint')) { $('#mintInput').value = qp.get('mint'); $('#checkForm').requestSubmit(); $('#check').scrollIntoView(); }
if (qp.get('wallet')) { $('#walletInput').value = qp.get('wallet'); scanWallet(qp.get('wallet')); $('#bag').scrollIntoView(); }

load().catch((e) => { $('#headline').textContent = 'Snapshot not available yet.'; console.error(e); });
