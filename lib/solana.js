// Direct Solana RPC reads: mint/freeze authority and supply straight from the mint account,
// and a wallet's SPL token holdings.
const RPC = () => process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

async function rpc(method, params) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(RPC(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    const json = await res.json();
    if (json.error) throw new Error(`RPC ${method}: ${json.error.message}`);
    return json.result;
  }
  throw new Error(`RPC ${method}: rate limited`);
}

// Returns Map<mint, {mintAuthority, freezeAuthority, supply, decimals, program}>
export async function mintAccounts(mints) {
  const out = new Map();
  for (let i = 0; i < mints.length; i += 100) {
    const chunk = mints.slice(i, i + 100);
    const result = await rpc('getMultipleAccounts', [chunk, { encoding: 'jsonParsed' }]);
    result.value.forEach((acc, j) => {
      const info = acc?.data?.parsed?.info;
      if (!info) return;
      out.set(chunk[j], {
        mintAuthority: info.mintAuthority ?? null,
        freezeAuthority: info.freezeAuthority ?? null,
        supply: info.supply,
        decimals: info.decimals,
        program: acc.owner === TOKEN_2022 ? 'token-2022' : 'spl-token',
      });
    });
  }
  return out;
}

// Non-zero token balances held by a wallet, across SPL Token and Token-2022.
export async function walletTokens(owner) {
  const all = [];
  for (const programId of [TOKEN_PROGRAM, TOKEN_2022]) {
    const r = await rpc('getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed' }]);
    for (const a of r.value) {
      const info = a.account.data.parsed.info;
      const amt = info.tokenAmount;
      if (Number(amt.uiAmount) > 0) all.push({ mint: info.mint, amount: Number(amt.uiAmount) });
    }
  }
  // merge duplicate mints
  const m = new Map();
  for (const x of all) m.set(x.mint, (m.get(x.mint) || 0) + x.amount);
  return [...m].map(([mint, amount]) => ({ mint, amount }));
}

export const isSolAddress = (s) => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
