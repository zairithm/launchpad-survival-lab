// Minimal CoinGecko Pro API client (onchain endpoints).
// The key is read from the environment only; it is never logged or returned.
const BASE = 'https://pro-api.coingecko.com/api/v3';

function key() {
  const k = process.env.COINGECKO_API_KEY;
  if (!k) throw new Error('COINGECKO_API_KEY is not set');
  return k;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function cg(path, params = {}, { retries = 4 } = {}) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      headers: { accept: 'application/json', 'x-cg-pro-api-key': key() },
    });
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    const body = (await res.text()).slice(0, 300);
    throw new Error(`CoinGecko ${res.status} on ${path}: ${body}`);
  }
}

// Up to 50 Solana token addresses per call (Analyst plan).
export async function tokensMulti(addresses, network = 'solana') {
  const out = [];
  for (let i = 0; i < addresses.length; i += 50) {
    const chunk = addresses.slice(i, i + 50);
    const json = await cg(`/onchain/networks/${network}/tokens/multi/${chunk.join(',')}`, {
      include: 'top_pools',
    });
    const pools = new Map((json.included || []).filter((x) => x.type === 'pool').map((p) => [p.id, p]));
    for (const t of json.data || []) {
      const top = (t.relationships?.top_pools?.data || []).map((r) => pools.get(r.id)).filter(Boolean);
      out.push({ ...t.attributes, top_pools: top });
    }
  }
  return out;
}

export async function tokenInfo(address, network = 'solana') {
  const json = await cg(`/onchain/networks/${network}/tokens/${address}/info`);
  return json.data?.attributes || null;
}
