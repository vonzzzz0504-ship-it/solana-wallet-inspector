import "dotenv/config";
import { pathToFileURL } from "node:url";
import {
  getAssets,
  getHoldings,
  getRecentTransactions,
  getSolBalanceLamports,
  isValidSolanaAddress,
  lamportsToSol,
  requireApiKey,
  resolveNetwork,
  type TransactionSummary,
} from "./index.js";
import {
  assessRisk,
  getTokenMarkets,
  getTokenSecurity,
  resolveCoinGeckoMode,
  WRAPPED_SOL_MINT,
  type CoinGeckoMode,
  type RiskAssessment,
  type TokenMarket,
  type TokenSecurity,
} from "./coingecko.js";

/**
 * "Dompetku Minggu Ini" — digest wallet Solana berbahasa Indonesia.
 *
 * Fitur baru yang dibangun untuk Long Tail Hackathon (Superteam × CoinGecko,
 * jendela bangun 1–15 Des 2026) di atas solana-wallet-inspector:
 * kepemilikan token dari Helius DAS diperkaya harga, likuiditas, dan sinyal
 * keamanan long-tail dari CoinGecko Onchain API, lalu diringkas menjadi
 * laporan bahasa manusia + kartu yang bisa dibagikan.
 */

export interface DigestToken {
  mint: string;
  name: string;
  symbol: string | null;
  amount: number;
  priceUsd: number | null;
  valueUsd: number | null;
  priceChange24hPct: number | null;
  totalReserveUsd: number | null;
  volume24hUsd: number | null;
  risk: RiskAssessment;
  security: TokenSecurity | null;
}

export interface WalletDigest {
  address: string;
  network: string;
  generatedAt: string;
  coinGeckoMode: CoinGeckoMode;
  solBalance: number;
  solPriceUsd: number | null;
  solValueUsd: number | null;
  /** Nilai SOL + semua token yang harganya terlacak. */
  totalValueUsd: number;
  nftCount: number;
  tokens: DigestToken[];
  transactions: TransactionSummary[];
  /** Kalimat ringkasan Bahasa Indonesia, siap dibaca/dibagikan. */
  narrative: string[];
  warnings: string[];
}

export function formatUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "-";
  const abs = Math.abs(value);
  const digits = abs >= 100 ? 0 : abs >= 1 ? 2 : 4;
  return (
    "$" +
    value.toLocaleString("id-ID", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
  );
}

export function formatPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "-";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1).replace(".", ",")}%`;
}

function buildNarrative(digest: Omit<WalletDigest, "narrative">): string[] {
  const lines: string[] = [];
  lines.push(
    `Dompet ini bernilai sekitar ${formatUsd(digest.totalValueUsd)} ` +
      `(${digest.solBalance.toFixed(4).replace(".", ",")} SOL` +
      (digest.tokens.length > 0
        ? ` + ${digest.tokens.length} token`
        : "") +
      (digest.nftCount > 0 ? ", dan juga memegang NFT" : "") +
      ").",
  );

  const priced = digest.tokens.filter((t) => t.valueUsd !== null);
  if (priced.length > 0) {
    const top = priced[0]!;
    lines.push(
      `Pegangan terbesarnya ${top.symbol ?? top.name} senilai ` +
        `${formatUsd(top.valueUsd)} (${formatPct(top.priceChange24hPct)} dalam 24 jam).`,
    );
  }

  const movers = digest.tokens
    .filter((t) => t.priceChange24hPct !== null)
    .sort(
      (a, b) =>
        Math.abs(b.priceChange24hPct!) - Math.abs(a.priceChange24hPct!),
    );
  if (movers.length > 0 && Math.abs(movers[0]!.priceChange24hPct!) >= 5) {
    const mover = movers[0]!;
    lines.push(
      `Gerakan paling terasa: ${mover.symbol ?? mover.name} ` +
        `${formatPct(mover.priceChange24hPct)} dalam 24 jam terakhir.`,
    );
  }

  const risky = digest.tokens.filter((t) => t.risk.level === "tinggi");
  if (risky.length > 0) {
    const names = risky
      .slice(0, 3)
      .map((t) => t.symbol ?? t.name)
      .join(", ");
    lines.push(
      `Perlu hati-hati: ${risky.length} token berisiko tinggi (${names}) — ` +
        `${risky[0]!.risk.flags[0] ?? "sinyal risikonya menyala"}.`,
    );
  } else if (digest.tokens.length > 0) {
    lines.push("Tidak ada token berisiko tinggi yang terdeteksi minggu ini.");
  }

  const unpriced = digest.tokens.filter((t) => t.priceUsd === null);
  if (unpriced.length > 0) {
    lines.push(
      `${unpriced.length} token tidak punya harga pasar yang terlacak di DEX, ` +
        "jadi nilainya tidak dihitung.",
    );
  }

  if (digest.transactions.length > 0) {
    const ok = digest.transactions.filter(
      (t) => t.status === "berhasil",
    ).length;
    lines.push(
      `Aktivitas terakhir: ${digest.transactions.length} transaksi, ` +
        `${ok} berhasil.`,
    );
  }
  return lines;
}

export async function buildDigest(address: string): Promise<WalletDigest> {
  if (!isValidSolanaAddress(address)) {
    throw new Error(
      `"${address}" bukan alamat publik Solana yang valid ` +
        "(harus base58 dan ter-decode menjadi 32 byte).",
    );
  }
  const apiKey = requireApiKey(process.env.HELIUS_API_KEY);
  const network = resolveNetwork(process.env.SOLANA_NETWORK);
  const mode = resolveCoinGeckoMode(
    process.env.COINGECKO_API_KEY,
    process.env.COINGECKO_API_TIER,
  );
  const warnings: string[] = [];
  if (mode === "keyless") {
    warnings.push(
      "Mode demo tanpa kunci CoinGecko (data publik GeckoTerminal, " +
        "rate limit rendah). Isi COINGECKO_API_KEY untuk data Analyst penuh.",
    );
  }

  const [lamports, holdings, assets, transactions] = await Promise.all([
    getSolBalanceLamports(network, apiKey, address),
    getHoldings(network, apiKey, address),
    getAssets(network, apiKey, address).catch(() => []),
    getRecentTransactions(network, apiKey, address).catch(() => []),
  ]);

  const nftCount = assets.filter(
    (a) => a.interface !== null && a.interface.includes("NFT"),
  ).length;

  // Harga SOL + semua token dalam satu batch CoinGecko.
  let markets = new Map<string, TokenMarket>();
  try {
    markets = await getTokenMarkets(mode, [
      WRAPPED_SOL_MINT,
      ...holdings.map((h) => h.mint),
    ]);
  } catch (error) {
    warnings.push(
      `Data pasar CoinGecko gagal diambil: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const solBalance = lamportsToSol(lamports);
  const solPriceUsd = markets.get(WRAPPED_SOL_MINT)?.priceUsd ?? null;
  const solValueUsd =
    solPriceUsd === null ? null : solBalance * solPriceUsd;

  // Urutkan token dari nilai terbesar; sinyal keamanan hanya untuk 10 teratas
  // agar panggilan API tetap hemat.
  const valued = holdings
    .map((holding) => {
      const market = markets.get(holding.mint) ?? null;
      const valueUsd =
        market?.priceUsd == null ? null : holding.amount * market.priceUsd;
      return { holding, market, valueUsd };
    })
    .sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));

  const securities = await Promise.allSettled(
    valued
      .slice(0, 10)
      .map(({ holding }) => getTokenSecurity(mode, holding.mint)),
  );
  const securityByMint = new Map<string, TokenSecurity>();
  securities.forEach((result, index) => {
    if (result.status === "fulfilled") {
      securityByMint.set(valued[index]!.holding.mint, result.value);
    }
  });

  const tokens: DigestToken[] = valued.map(({ holding, market, valueUsd }) => {
    const security = securityByMint.get(holding.mint) ?? null;
    return {
      mint: holding.mint,
      name: market?.name ?? holding.name,
      symbol: market?.symbol ?? holding.symbol,
      amount: holding.amount,
      priceUsd: market?.priceUsd ?? null,
      valueUsd,
      priceChange24hPct: market?.priceChange24hPct ?? null,
      totalReserveUsd: market?.totalReserveUsd ?? null,
      volume24hUsd: market?.volume24hUsd ?? null,
      risk: assessRisk(market, security),
      security,
    };
  });

  const totalValueUsd =
    (solValueUsd ?? 0) +
    tokens.reduce((sum, t) => sum + (t.valueUsd ?? 0), 0);

  const partial: Omit<WalletDigest, "narrative"> = {
    address,
    network,
    generatedAt: new Date().toISOString(),
    coinGeckoMode: mode,
    solBalance,
    solPriceUsd,
    solValueUsd,
    totalValueUsd,
    nftCount,
    tokens,
    transactions,
    warnings,
  };
  return { ...partial, narrative: buildNarrative(partial) };
}

// ---------------------------------------------------------------------------
// CLI: npx tsx src/digest.ts <WALLET_ADDRESS>
// ---------------------------------------------------------------------------

export async function main(argv: string[]): Promise<number> {
  const address = argv[2]?.trim();
  if (!address || argv.length > 3) {
    console.error("Penggunaan: npx tsx src/digest.ts <WALLET_ADDRESS>");
    return 1;
  }
  try {
    const digest = await buildDigest(address);
    console.log(`Dompetku Minggu Ini — ${digest.address}`);
    console.log(
      `Nilai total: ${formatUsd(digest.totalValueUsd)} ` +
        `(SOL ${formatUsd(digest.solValueUsd)} @ ${formatUsd(digest.solPriceUsd)})`,
    );
    console.log("");
    for (const line of digest.narrative) console.log(`• ${line}`);
    console.log("");
    for (const token of digest.tokens.slice(0, 10)) {
      console.log(
        `${token.symbol ?? token.name}: ${formatUsd(token.valueUsd)} ` +
          `(${formatPct(token.priceChange24hPct)} 24j, risiko ${token.risk.level} ${token.risk.score}/100)`,
      );
      for (const flag of token.risk.flags) console.log(`   - ${flag}`);
    }
    for (const warning of digest.warnings) {
      console.log(`\nCatatan: ${warning}`);
    }
    console.log("\nData harga & likuiditas: CoinGecko API.");
    return 0;
  } catch (error) {
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main(process.argv)
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(
        `Error: ${error instanceof Error ? error.message : String(error)}`,
      );
      process.exitCode = 1;
    });
}
