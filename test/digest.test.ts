import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assessRisk,
  parseTokenInfo,
  parseTokensMulti,
  resolveCoinGeckoMode,
} from "../src/coingecko.js";
import { formatPct, formatUsd } from "../src/digest.js";
import { parseHoldings } from "../src/index.js";
import { renderShareCard } from "../src/server.js";

const MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"; // USDC

describe("resolveCoinGeckoMode", () => {
  it("tanpa kunci = keyless, kunci Analyst = pro, tier demo = demo", () => {
    assert.equal(resolveCoinGeckoMode(undefined, undefined), "keyless");
    assert.equal(resolveCoinGeckoMode("your_api_key_here", "pro"), "keyless");
    assert.equal(resolveCoinGeckoMode("CG-xxx", undefined), "pro");
    assert.equal(resolveCoinGeckoMode("CG-xxx", "demo"), "demo");
  });
});

describe("parseHoldings", () => {
  it("hanya mengambil aset fungible dengan saldo > 0", () => {
    const holdings = parseHoldings({
      items: [
        {
          id: MINT,
          interface: "FungibleToken",
          content: { metadata: { name: "USD Coin", symbol: "USDC" } },
          token_info: { balance: 5_000_000, decimals: 6 },
        },
        {
          id: "NFT1",
          interface: "V1_NFT",
          content: { metadata: { name: "Gambar" } },
          token_info: { balance: 1, decimals: 0 },
        },
        {
          id: "KOSONG",
          interface: "FungibleToken",
          content: { metadata: {} },
          token_info: { balance: 0, decimals: 6 },
        },
      ],
    });
    assert.equal(holdings.length, 1);
    assert.equal(holdings[0]!.symbol, "USDC");
    assert.equal(holdings[0]!.amount, 5);
  });
});

describe("parseTokensMulti", () => {
  it("memetakan harga string dan pool teratas dari included", () => {
    const markets = parseTokensMulti({
      data: [
        {
          id: `solana_${MINT}`,
          type: "token",
          attributes: {
            address: MINT,
            name: "USD Coin",
            symbol: "USDC",
            price_usd: "1.0001",
            fdv_usd: "1000000",
            total_reserve_in_usd: "5000000",
            volume_usd: { h24: "123456" },
          },
          relationships: {
            top_pools: { data: [{ id: "solana_POOL1", type: "pool" }] },
          },
        },
      ],
      included: [
        {
          id: "solana_POOL1",
          type: "pool",
          attributes: {
            address: "POOL1",
            reserve_in_usd: "4000000",
            pool_created_at: "2024-01-01T00:00:00Z",
            price_change_percentage: { h24: "0.02" },
            transactions: { h24: { buys: 100, sells: 90 } },
          },
        },
      ],
    });
    const market = markets.get(MINT)!;
    assert.equal(market.priceUsd, 1.0001);
    assert.equal(market.totalReserveUsd, 5_000_000);
    assert.equal(market.volume24hUsd, 123_456);
    assert.equal(market.topPoolAddress, "POOL1");
    assert.equal(market.buys24h, 100);
  });
});

describe("parseTokenInfo + assessRisk", () => {
  it("token sehat = risiko rendah tanpa bendera", () => {
    const security = parseTokenInfo(
      {
        data: {
          attributes: {
            gt_score: 95,
            holders: {
              count: 100_000,
              distribution_percentage: { top_10: "12.5" },
            },
            mint_authority: null,
            freeze_authority: null,
            is_honeypot: false,
          },
        },
      },
      MINT,
    );
    assert.equal(security.mintAuthorityActive, false);
    assert.equal(security.top10HolderPct, 12.5);
    const risk = assessRisk(
      {
        address: MINT,
        name: "USD Coin",
        symbol: "USDC",
        priceUsd: 1,
        fdvUsd: null,
        marketCapUsd: null,
        totalReserveUsd: 50_000_000,
        volume24hUsd: null,
        priceChange24hPct: 0,
        topPoolAddress: "POOL1",
        topPoolReserveUsd: 40_000_000,
        topPoolCreatedAt: "2024-01-01T00:00:00Z",
        buys24h: null,
        sells24h: null,
      },
      security,
      new Date("2026-12-12T00:00:00Z"),
    );
    assert.equal(risk.level, "rendah");
    assert.equal(risk.flags.length, 0);
  });

  it("token long-tail berbahaya = risiko tinggi dengan alasan Indonesia", () => {
    const security = parseTokenInfo(
      {
        data: {
          attributes: {
            gt_score: 20,
            holders: { count: 40, distribution_percentage: { top_10: 80 } },
            mint_authority: "SomeAuthority111111111111111111111111111",
            freeze_authority: "SomeAuthority111111111111111111111111111",
            is_honeypot: false,
          },
        },
      },
      MINT,
    );
    const risk = assessRisk(
      {
        address: MINT,
        name: "Token Baru",
        symbol: "BARU",
        priceUsd: 0.001,
        fdvUsd: null,
        marketCapUsd: null,
        totalReserveUsd: 500,
        volume24hUsd: null,
        priceChange24hPct: 300,
        topPoolAddress: "POOL2",
        topPoolReserveUsd: 500,
        topPoolCreatedAt: "2026-12-11T00:00:00Z",
        buys24h: null,
        sells24h: null,
      },
      security,
      new Date("2026-12-12T00:00:00Z"),
    );
    assert.equal(risk.level, "tinggi");
    assert.ok(risk.score >= 50);
    assert.ok(risk.flags.some((f) => f.includes("likuiditas sangat tipis")));
    assert.ok(risk.flags.some((f) => f.includes("mint authority")));
    assert.ok(risk.flags.some((f) => f.includes("80%")));
  });

  it("tanpa data pasar tetap dinilai, bukan crash", () => {
    const risk = assessRisk(null, null);
    assert.ok(risk.score >= 40);
    assert.ok(risk.flags[0]!.includes("tidak ada harga pasar"));
  });
});

describe("format & kartu share", () => {
  it("format USD/persen gaya Indonesia", () => {
    assert.equal(formatUsd(null), "-");
    assert.ok(formatUsd(1234.5).startsWith("$1"));
    assert.equal(formatPct(5.25), "+5,3%");
    assert.equal(formatPct(null), "-");
  });

  it("kartu SVG memuat atribusi CoinGecko dan nilai total", () => {
    const svg = renderShareCard({
      address: MINT,
      network: "mainnet",
      generatedAt: "2026-12-12T00:00:00Z",
      coinGeckoMode: "keyless",
      solBalance: 1,
      solPriceUsd: 100,
      solValueUsd: 100,
      totalValueUsd: 100,
      nftCount: 0,
      tokens: [],
      transactions: [],
      narrative: ["Dompet ini bernilai sekitar $100."],
      warnings: [],
    });
    assert.ok(svg.includes("Dompetku Minggu Ini"));
    assert.ok(svg.includes("CoinGecko API"));
    assert.ok(svg.includes("$100"));
  });
});
