// GET /api/wallet?address=<wallet>  ->  survival breakdown of every SPL token the wallet holds.
// Holdings come from Solana RPC; token state comes from CoinGecko onchain data.
import { tokensMulti } from '../lib/cg.js';
import { classify } from '../lib/survival.js';
import { walletTokens, isSolAddress } from '../lib/solana.js';

export default async function handler(req, res) {
  const address = String(req.query.address || '').trim();
  if (!isSolAddress(address)) return res.status(400).json({ error: 'Not a valid Solana wallet address' });
  try {
    const held = (await walletTokens(address)).slice(0, 300);
    const tokens = await tokensMulti(held.map((h) => h.mint));
    const byMint = new Map(tokens.map((t) => [t.address, t]));
    const rows = held.map((h) => {
      const t = byMint.get(h.mint);
      if (!t) return { mint: h.mint, amount: h.amount, state: 'dead', name: null, symbol: null, valueUsd: 0, liquidity: 0 };
      const price = Number(t.price_usd) || 0;
      return {
        mint: h.mint,
        amount: h.amount,
        name: t.name,
        symbol: t.symbol,
        image: t.image_url,
        state: classify(t),
        priceUsd: price,
        valueUsd: price * h.amount,
        liquidity: Number(t.total_reserve_in_usd) || 0,
        volume24h: Number(t.volume_usd?.h24) || 0,
        launchpad: !!t.launchpad_details,
      };
    });
    rows.sort((a, b) => b.valueUsd - a.valueUsd);
    res.setHeader('cache-control', 's-maxage=60');
    return res.status(200).json({ address, count: rows.length, rows });
  } catch (e) {
    return res.status(502).json({ error: 'Upstream error', detail: e.message });
  }
}
