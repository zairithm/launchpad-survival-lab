// GET /api/check?mint=<SPL mint>  ->  live survival verdict for one token.
// Combines CoinGecko onchain data (liquidity, volume, launchpad, holders, security)
// with the mint account read directly from Solana.
import { tokensMulti, tokenInfo } from '../lib/cg.js';
import { classify, explain, lastTradeHours } from '../lib/survival.js';
import { mintAccounts, isSolAddress } from '../lib/solana.js';

export default async function handler(req, res) {
  const mint = String(req.query.mint || '').trim();
  if (!isSolAddress(mint)) return res.status(400).json({ error: 'Not a valid Solana mint address' });
  try {
    const [tokens, info, accs] = await Promise.all([
      tokensMulti([mint]),
      tokenInfo(mint).catch(() => null),
      mintAccounts([mint]).catch(() => new Map()),
    ]);
    const t = tokens[0];
    const onchain = accs.get(mint) || null;
    if (!t) {
      return res.status(200).json({ mint, found: false, state: 'dead', why: 'No pools indexed on CoinGecko for this mint.', onchain });
    }
    const state = classify(t);
    res.setHeader('cache-control', 's-maxage=120, stale-while-revalidate=600');
    return res.status(200).json({
      mint,
      found: true,
      name: t.name,
      symbol: t.symbol,
      image: t.image_url,
      state,
      why: explain(state),
      liquidity: Number(t.total_reserve_in_usd) || 0,
      volume24h: Number(t.volume_usd?.h24) || 0,
      fdv: Number(t.fdv_usd) || 0,
      lastTradeHours: lastTradeHours(t),
      launchpad: t.launchpad_details || info?.launchpad_details || null,
      pools: t.top_pools.map((p) => ({
        address: p.attributes.address,
        name: p.attributes.name,
        dex: p.relationships?.dex?.data?.id,
        liquidity: Number(p.attributes.reserve_in_usd) || 0,
        volume24h: Number(p.attributes.volume_usd?.h24) || 0,
      })),
      holders: info?.holders || null,
      gtScore: info?.gt_score ?? null,
      categories: info?.gt_category_ids || [],
      onchain,
    });
  } catch (e) {
    return res.status(502).json({ error: 'Upstream error', detail: e.message.replace(/x-cg-pro-api-key=\S+/g, '') });
  }
}
