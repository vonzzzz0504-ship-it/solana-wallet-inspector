/**
 * Klien CoinGecko Onchain API (data DEX long-tail) untuk jaringan Solana.
 *
 * Mode akses:
 * - `pro`  : COINGECKO_API_KEY terisi, COINGECKO_API_TIER=pro (bawaan).
 *            Base https://pro-api.coingecko.com/api/v3, header x-cg-pro-api-key.
 *            Kunci Analyst hackathon memakai mode ini.
 * - `demo` : COINGECKO_API_TIER=demo. Base https://api.coingecko.com/api/v3,
 *            header x-cg-demo-api-key.
 * - `keyless`: tanpa kunci, fallback ke API publik GeckoTerminal
 *            (https://api.geckoterminal.com/api/v2) yang bentuk JSON-nya sama
 *            tetapi rate limit-nya rendah. Mode ini hanya agar demo tetap bisa
 *            dicoba sebelum kunci tiba; diberi label jelas di UI.
 *
 * Endpoint yang dipakai (network id Solana = "solana"):
 * - GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools
 * - GET /onchain/networks/solana/tokens/{address}/info
 */

export type CoinGeckoMode = "pro" | "demo" | "keyless";

export interface TokenMarket {
  address: string;
  name: string | null;
  symbol: string | null;
  priceUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  /** Total likuiditas (reserve) semua pool, USD. */
  totalReserveUsd: number | null;
  volume24hUsd: number | null;
  /** Perubahan harga 24 jam dari pool teratas, persen. */
  priceChange24hPct: number | null;
  topPoolAddress: string | null;
  topPoolReserveUsd: number | null;
  topPoolCreatedAt: string | null;
  buys24h: number | null;
  sells24h: number | null;
}

export interface TokenSecurity {
  address: string;
  gtScore: number | null;
  holderCount: number | null;
  /** Persen suplai dipegang 10 holder teratas. */
  top10HolderPct: number | null;
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
  isHoneypot: boolean | null;
}

const REQUEST_TIMEOUT_MS = 15_000;
export const WRAPPED_SOL_MINT =
  "So11111111111111111111111111111111111111112";

export function resolveCoinGeckoMode(
  apiKey: string | undefined,
  tier: string | undefined,
): CoinGeckoMode {
  const key = apiKey?.trim();
  if (!key || key === "your_api_key_here") return "keyless";
  return tier?.trim().toLowerCase() === "demo" ? "demo" : "pro";
}

function baseUrl(mode: CoinGeckoMode): string {
  if (mode === "pro") return "https://pro-api.coingecko.com/api/v3/onchain";
  if (mode === "demo") return "https://api.coingecko.com/api/v3/onchain";
  return "https://api.geckoterminal.com/api/v2";
}

function headers(mode: CoinGeckoMode, apiKey: string | undefined) {
  const base: Record<string, string> = { Accept: "application/json" };
  const key = apiKey?.trim();
  if (mode === "pro" && key) base["x-cg-pro-api-key"] = key;
  if (mode === "demo" && key) base["x-cg-demo-api-key"] = key;
  return base;
}

async function fetchJson(url: string, mode: CoinGeckoMode): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: headers(mode, process.env.COINGECKO_API_KEY),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Gagal menghubungi CoinGecko API: ${reason}`);
  }
  const text = await response.text();
  let data: unknown = null;
  if (text.length > 0) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      throw new Error(
        `CoinGecko API mengembalikan respons bukan JSON (HTTP ${response.status}).`,
      );
    }
  }
  if (!response.ok) {
    throw new Error(`CoinGecko API error HTTP ${response.status}`);
  }
  return data;
}

// ---------------------------------------------------------------------------
// Parsing (fungsi murni, diuji dengan data mock)
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Angka API onchain sering berupa string desimal. */
function asDecimal(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Parse respons tokens/multi?include=top_pools menjadi peta mint -> pasar. */
export function parseTokensMulti(data: unknown): Map<string, TokenMarket> {
  const markets = new Map<string, TokenMarket>();
  if (!isRecord(data)) return markets;

  const pools = new Map<string, Record<string, unknown>>();
  if (Array.isArray(data.included)) {
    for (const item of data.included) {
      if (!isRecord(item)) continue;
      const id = asString(item.id);
      const attributes = isRecord(item.attributes) ? item.attributes : {};
      if (id) pools.set(id, attributes);
    }
  }

  const items = Array.isArray(data.data)
    ? data.data
    : isRecord(data.data)
      ? [data.data]
      : [];

  for (const item of items) {
    if (!isRecord(item)) continue;
    const attributes = isRecord(item.attributes) ? item.attributes : {};
    const address = asString(attributes.address);
    if (!address) continue;

    const volume = isRecord(attributes.volume_usd)
      ? attributes.volume_usd
      : {};

    let topPoolId: string | null = null;
    const relationships = isRecord(item.relationships)
      ? item.relationships
      : {};
    const topPools = isRecord(relationships.top_pools)
      ? relationships.top_pools
      : {};
    if (Array.isArray(topPools.data) && isRecord(topPools.data[0])) {
      topPoolId = asString(topPools.data[0].id);
    }
    const pool = topPoolId ? pools.get(topPoolId) : undefined;

    let priceChange24hPct: number | null = null;
    let buys24h: number | null = null;
    let sells24h: number | null = null;
    if (pool) {
      const change = isRecord(pool.price_change_percentage)
        ? pool.price_change_percentage
        : {};
      priceChange24hPct = asDecimal(change.h24);
      const tx = isRecord(pool.transactions) ? pool.transactions : {};
      const h24 = isRecord(tx.h24) ? tx.h24 : {};
      buys24h = asDecimal(h24.buys);
      sells24h = asDecimal(h24.sells);
    }

    markets.set(address, {
      address,
      name: asString(attributes.name),
      symbol: asString(attributes.symbol),
      priceUsd: asDecimal(attributes.price_usd),
      fdvUsd: asDecimal(attributes.fdv_usd),
      marketCapUsd: asDecimal(attributes.market_cap_usd),
      totalReserveUsd: asDecimal(attributes.total_reserve_in_usd),
      volume24hUsd: asDecimal(volume.h24),
      priceChange24hPct,
      topPoolAddress: pool ? asString(pool.address) : null,
      topPoolReserveUsd: pool ? asDecimal(pool.reserve_in_usd) : null,
      topPoolCreatedAt: pool ? asString(pool.pool_created_at) : null,
      buys24h,
      sells24h,
    });
  }
  return markets;
}

/** Parse respons tokens/{address}/info (keamanan & holder). */
export function parseTokenInfo(
  data: unknown,
  address: string,
): TokenSecurity {
  const root = isRecord(data) ? data : {};
  const item = isRecord(root.data) ? root.data : {};
  const attributes = isRecord(item.attributes) ? item.attributes : {};
  const holders = isRecord(attributes.holders) ? attributes.holders : {};
  const distribution = isRecord(holders.distribution_percentage)
    ? holders.distribution_percentage
    : {};

  const authorityActive = (value: unknown): boolean | null => {
    if (value === null) return false;
    if (typeof value === "string") return value.length > 0;
    return null;
  };

  return {
    address,
    gtScore: asDecimal(attributes.gt_score),
    holderCount: asDecimal(holders.count),
    top10HolderPct: asDecimal(distribution.top_10),
    mintAuthorityActive: authorityActive(attributes.mint_authority),
    freezeAuthorityActive: authorityActive(attributes.freeze_authority),
    isHoneypot:
      typeof attributes.is_honeypot === "boolean"
        ? attributes.is_honeypot
        : null,
  };
}

// ---------------------------------------------------------------------------
// Skor risiko (fungsi murni)
// ---------------------------------------------------------------------------

export interface RiskAssessment {
  /** 0 (paling aman) sampai 100 (paling berisiko). */
  score: number;
  level: "rendah" | "sedang" | "tinggi";
  /** Alasan dalam Bahasa Indonesia, siap ditampilkan. */
  flags: string[];
}

export function assessRisk(
  market: TokenMarket | null,
  security: TokenSecurity | null,
  now: Date = new Date(),
): RiskAssessment {
  let score = 0;
  const flags: string[] = [];

  if (!market || market.priceUsd === null) {
    score += 40;
    flags.push("tidak ada harga pasar yang terlacak di DEX");
  }

  const reserve = market?.totalReserveUsd ?? market?.topPoolReserveUsd;
  if (reserve !== null && reserve !== undefined) {
    if (reserve < 1_000) {
      score += 30;
      flags.push("likuiditas sangat tipis (di bawah $1 ribu)");
    } else if (reserve < 10_000) {
      score += 20;
      flags.push("likuiditas tipis (di bawah $10 ribu)");
    } else if (reserve < 100_000) {
      score += 10;
      flags.push("likuiditas masih kecil (di bawah $100 ribu)");
    }
  }

  if (market?.topPoolCreatedAt) {
    const ageDays =
      (now.getTime() - new Date(market.topPoolCreatedAt).getTime()) /
      86_400_000;
    if (Number.isFinite(ageDays) && ageDays < 7) {
      score += 15;
      flags.push("pool utamanya baru berumur kurang dari seminggu");
    } else if (Number.isFinite(ageDays) && ageDays < 30) {
      score += 5;
      flags.push("pool utamanya belum berumur sebulan");
    }
  }

  if (security?.isHoneypot) {
    score += 40;
    flags.push("terindikasi honeypot (bisa beli, sulit jual)");
  }
  if (security?.mintAuthorityActive) {
    score += 20;
    flags.push("mint authority masih aktif, suplai bisa ditambah sepihak");
  }
  if (security?.freezeAuthorityActive) {
    score += 15;
    flags.push("freeze authority masih aktif, token bisa dibekukan sepihak");
  }
  if (security?.top10HolderPct !== null && security?.top10HolderPct !== undefined) {
    if (security.top10HolderPct > 50) {
      score += 20;
      flags.push(
        `10 holder teratas menguasai ${security.top10HolderPct.toFixed(0)}% suplai`,
      );
    } else if (security.top10HolderPct > 30) {
      score += 10;
      flags.push(
        `10 holder teratas menguasai ${security.top10HolderPct.toFixed(0)}% suplai`,
      );
    }
  }
  if (
    security?.gtScore !== null &&
    security?.gtScore !== undefined &&
    security.gtScore < 50
  ) {
    score += 10;
    flags.push(
      `skor kepercayaan GT Score rendah (${Math.floor(security.gtScore)}/100)`,
    );
  }

  score = Math.min(100, score);
  return {
    score,
    level: score < 25 ? "rendah" : score < 50 ? "sedang" : "tinggi",
    flags,
  };
}

// ---------------------------------------------------------------------------
// Panggilan API
// ---------------------------------------------------------------------------

/** Harga & likuiditas batch, maks. 30 mint per panggilan. */
export async function getTokenMarkets(
  mode: CoinGeckoMode,
  mints: string[],
): Promise<Map<string, TokenMarket>> {
  const markets = new Map<string, TokenMarket>();
  const unique = [...new Set(mints)];
  for (let i = 0; i < unique.length; i += 30) {
    const batch = unique.slice(i, i + 30);
    const url =
      `${baseUrl(mode)}/networks/solana/tokens/multi/` +
      `${batch.map(encodeURIComponent).join(",")}?include=top_pools`;
    const data = await fetchJson(url, mode);
    for (const [mint, market] of parseTokensMulti(data)) {
      markets.set(mint, market);
    }
  }
  return markets;
}

export async function getTokenSecurity(
  mode: CoinGeckoMode,
  mint: string,
): Promise<TokenSecurity> {
  const url =
    `${baseUrl(mode)}/networks/solana/tokens/` +
    `${encodeURIComponent(mint)}/info`;
  const data = await fetchJson(url, mode);
  return parseTokenInfo(data, mint);
}
