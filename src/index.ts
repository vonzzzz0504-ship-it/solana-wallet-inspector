import "dotenv/config";
import { pathToFileURL } from "node:url";

/**
 * solana-wallet-inspector
 *
 * Endpoint mengikuti dokumentasi Helius terbaru (diperiksa 2026-12-12 dari
 * https://www.helius.dev/docs/llms.txt):
 * - Saldo: JSON-RPC `getBalance` ke https://{network}.helius-rpc.com/?api-key=...
 * - Aset: DAS API JSON-RPC `getAssetsByOwner` (displayOptions.showFungible
 *   wajib true agar token SPL/Token-2022 ikut tampil).
 * - Transaksi: Enhanced Transactions API kini legacy/maintenance mode dan
 *   penggantinya adalah Parsed Events. Karena dokumentasi Parsed Events
 *   hanya menyebut host mainnet, mainnet memakai
 *   POST /v1/parsed-events/transaction-history, sedangkan devnet (yang
 *   dinyatakan didukung Enhanced Transactions, retensi 2 minggu) memakai
 *   GET /v0/addresses/{address}/transactions.
 */

export type SolanaNetwork = "devnet" | "mainnet";

export interface AssetSummary {
  id: string;
  name: string;
  symbol: string | null;
  interface: string | null;
  amount: string | null;
}

export interface TransactionSummary {
  signature: string;
  type: string;
  description: string | null;
  timestamp: number | null;
  status: "berhasil" | "gagal";
}

const LAMPORTS_PER_SOL = 1_000_000_000;
const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const REQUEST_TIMEOUT_MS = 15_000;

// ---------------------------------------------------------------------------
// Validasi alamat & konversi (fungsi murni, diuji dengan data mock)
// ---------------------------------------------------------------------------

/** Decode base58 menjadi byte; mengembalikan null bila ada karakter ilegal. */
export function decodeBase58(value: string): Uint8Array | null {
  if (value.length === 0) return null;

  const bytes: number[] = [0];
  for (const char of value) {
    const digit = BASE58_ALPHABET.indexOf(char);
    if (digit === -1) return null;

    let carry = digit;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i]! * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }

  // Setiap '1' di awal mewakili satu byte nol di depan.
  let leadingZeros = 0;
  while (leadingZeros < value.length && value[leadingZeros] === "1") {
    leadingZeros++;
  }

  const body =
    bytes.length === 1 && bytes[0] === 0 ? [] : bytes.reverse();
  return new Uint8Array([...new Array<number>(leadingZeros).fill(0), ...body]);
}

/**
 * Alamat publik Solana valid = string base58 yang ter-decode menjadi
 * tepat 32 byte (ukuran public key Ed25519).
 */
export function isValidSolanaAddress(address: string): boolean {
  if (typeof address !== "string") return false;
  const trimmed = address.trim();
  if (trimmed.length < 32 || trimmed.length > 44) return false;
  const decoded = decodeBase58(trimmed);
  return decoded !== null && decoded.length === 32;
}

export function lamportsToSol(lamports: number): number {
  return lamports / LAMPORTS_PER_SOL;
}

/** Format SOL tanpa nol berlebih di belakang, mis. 1_500_000_000 -> "1.5". */
export function formatSol(lamports: number): string {
  return lamportsToSol(lamports)
    .toFixed(9)
    .replace(/\.?0+$/, "");
}

export function resolveNetwork(raw: string | undefined): SolanaNetwork {
  const value = (raw ?? "devnet").trim().toLowerCase();
  if (value === "devnet") return "devnet";
  if (value === "mainnet" || value === "mainnet-beta") return "mainnet";
  throw new Error(
    `SOLANA_NETWORK tidak dikenal: "${raw}". Gunakan "devnet" atau "mainnet".`,
  );
}

export function requireApiKey(raw: string | undefined): string {
  const key = raw?.trim();
  if (!key || key === "your_api_key_here") {
    throw new Error(
      "HELIUS_API_KEY belum diisi. Salin .env.example menjadi .env lalu isi API key dari https://dashboard.helius.dev",
    );
  }
  return key;
}

// ---------------------------------------------------------------------------
// Parsing respons API (fungsi murni, diuji dengan data mock)
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function shorten(value: string): string {
  return value.length > 12 ? `${value.slice(0, 6)}…${value.slice(-6)}` : value;
}

/** Parse hasil DAS `getAssetsByOwner`, maksimal 10 item teratas. */
export function parseAssets(result: unknown, limit = 10): AssetSummary[] {
  if (!isRecord(result) || !Array.isArray(result.items)) return [];

  return result.items.slice(0, limit).map((item) => {
    const asset = isRecord(item) ? item : {};
    const content = isRecord(asset.content) ? asset.content : {};
    const metadata = isRecord(content.metadata) ? content.metadata : {};
    const tokenInfo = isRecord(asset.token_info) ? asset.token_info : {};

    const id = asString(asset.id) ?? "-";
    const balance = asNumber(tokenInfo.balance);
    const decimals = asNumber(tokenInfo.decimals) ?? 0;
    const amount =
      balance === null
        ? null
        : (balance / 10 ** decimals)
            .toFixed(Math.min(decimals, 9))
            .replace(/\.?0+$/, "");

    return {
      id,
      name: asString(metadata.name) ?? shorten(id),
      symbol: asString(metadata.symbol),
      interface: asString(asset.interface),
      amount,
    };
  });
}

/** Parse respons Enhanced Transactions (array datar, dipakai di devnet). */
export function parseEnhancedTransactions(data: unknown): TransactionSummary[] {
  if (!Array.isArray(data)) return [];

  return data.map((item) => {
    const tx = isRecord(item) ? item : {};
    return {
      signature: asString(tx.signature) ?? "-",
      type: asString(tx.type) ?? "UNKNOWN",
      description: asString(tx.description),
      timestamp: asNumber(tx.timestamp),
      status: tx.transactionError == null ? "berhasil" : "gagal",
    };
  });
}

/** Parse respons Parsed Events transaction-history (dipakai di mainnet). */
export function parseParsedEventTransactions(
  data: unknown,
): TransactionSummary[] {
  if (!isRecord(data) || !Array.isArray(data.data)) return [];

  return data.data.map((item) => {
    const entry = isRecord(item) ? item : {};
    const parsed = isRecord(entry.parsed) ? entry.parsed : {};
    const summary = isRecord(parsed.summary) ? parsed.summary : {};

    const failed =
      entry.parserStatus !== "OK" ||
      parsed.error != null ||
      (asString(parsed.transactionStatus) !== null &&
        parsed.transactionStatus !== "OK");

    // summary bisa null untuk transaksi tanpa aksi tingkat-transaksi yang
    // dikenali; turun ke tipe instruksi pertama yang ter-parse.
    let instructionType: string | null = null;
    if (Array.isArray(parsed.instructions)) {
      const instructions = parsed.instructions.filter(isRecord);
      // Prioritas: tipe ringkasan instruksi, lalu nama instruksi
      // (lewati instruksi compute-budget yang tidak informatif),
      // terakhir nama program.
      for (const raw of instructions) {
        const ixSummary = isRecord(raw.summary) ? raw.summary : {};
        instructionType = asString(ixSummary.type);
        if (instructionType) break;
      }
      if (!instructionType) {
        for (const raw of instructions) {
          const name = asString(raw.instructionName);
          if (name && !name.startsWith("set_compute_unit")) {
            instructionType = name;
            break;
          }
        }
      }
      if (!instructionType) {
        for (const raw of instructions) {
          instructionType = asString(raw.programName);
          if (instructionType) break;
        }
      }
    }

    return {
      signature: asString(entry.signature) ?? "-",
      type: asString(summary.type) ?? instructionType ?? "unknown",
      description: asString(summary.description),
      timestamp: asNumber(parsed.blockTime),
      status: failed ? "gagal" : "berhasil",
    };
  });
}

// ---------------------------------------------------------------------------
// Klien Helius
// ---------------------------------------------------------------------------

function rpcUrl(network: SolanaNetwork, apiKey: string): string {
  return `https://${network}.helius-rpc.com/?api-key=${encodeURIComponent(apiKey)}`;
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    // Jangan pernah mencetak URL utuh: URL mengandung API key.
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Gagal menghubungi Helius API: ${reason}`);
  }

  const text = await response.text();
  let data: unknown = null;
  if (text.length > 0) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      throw new Error(
        `Helius API mengembalikan respons bukan JSON (HTTP ${response.status}).`,
      );
    }
  }

  if (!response.ok) {
    const detail =
      isRecord(data) && typeof data.error === "string"
        ? `: ${data.error}`
        : "";
    throw new Error(`Helius API error HTTP ${response.status}${detail}`);
  }
  return data;
}

async function rpcCall(
  network: SolanaNetwork,
  apiKey: string,
  method: string,
  params: unknown,
): Promise<unknown> {
  const data = await fetchJson(rpcUrl(network, apiKey), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "solana-wallet-inspector", method, params }),
  });

  if (isRecord(data) && data.error != null) {
    const rpcError = isRecord(data.error) ? data.error : {};
    const message = asString(rpcError.message) ?? JSON.stringify(data.error);
    throw new Error(`RPC ${method} gagal: ${message}`);
  }
  return isRecord(data) ? data.result : null;
}

export async function getSolBalanceLamports(
  network: SolanaNetwork,
  apiKey: string,
  address: string,
): Promise<number> {
  const result = await rpcCall(network, apiKey, "getBalance", [address]);
  const value = isRecord(result) ? asNumber(result.value) : null;
  if (value === null) {
    throw new Error("Respons getBalance tidak berisi result.value (lamports).");
  }
  return value;
}

export async function getAssets(
  network: SolanaNetwork,
  apiKey: string,
  address: string,
): Promise<AssetSummary[]> {
  const result = await rpcCall(network, apiKey, "getAssetsByOwner", {
    ownerAddress: address,
    page: 1,
    limit: 10,
    displayOptions: {
      showFungible: true,
      showGrandTotal: true,
    },
  });
  return parseAssets(result, 10);
}

export interface Holding {
  mint: string;
  name: string;
  symbol: string | null;
  /** Jumlah token dalam satuan UI (sudah dibagi 10^decimals). */
  amount: number;
}

/** Parse hanya aset fungible (token) dari hasil DAS, untuk digest. */
export function parseHoldings(result: unknown): Holding[] {
  if (!isRecord(result) || !Array.isArray(result.items)) return [];

  const holdings: Holding[] = [];
  for (const item of result.items) {
    const asset = isRecord(item) ? item : {};
    const kind = asString(asset.interface);
    if (kind !== "FungibleToken" && kind !== "FungibleAsset") continue;
    const tokenInfo = isRecord(asset.token_info) ? asset.token_info : {};
    const balance = asNumber(tokenInfo.balance);
    const decimals = asNumber(tokenInfo.decimals) ?? 0;
    const mint = asString(asset.id);
    if (!mint || balance === null || balance <= 0) continue;
    const content = isRecord(asset.content) ? asset.content : {};
    const metadata = isRecord(content.metadata) ? content.metadata : {};
    holdings.push({
      mint,
      name: asString(metadata.name) ?? shorten(mint),
      symbol: asString(metadata.symbol),
      amount: balance / 10 ** decimals,
    });
  }
  return holdings;
}

export async function getHoldings(
  network: SolanaNetwork,
  apiKey: string,
  address: string,
): Promise<Holding[]> {
  const result = await rpcCall(network, apiKey, "getAssetsByOwner", {
    ownerAddress: address,
    page: 1,
    limit: 100,
    displayOptions: { showFungible: true },
  });
  return parseHoldings(result);
}

export async function getRecentTransactions(
  network: SolanaNetwork,
  apiKey: string,
  address: string,
): Promise<TransactionSummary[]> {
  if (network === "mainnet") {
    // Parsed Events: pengganti Enhanced Transactions untuk build baru.
    const data = await fetchJson(
      `https://mainnet.helius-rpc.com/v1/parsed-events/transaction-history?api-key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address,
          limit: 5,
          sortOrder: "desc",
          commitment: "confirmed",
        }),
      },
    );
    return parseParsedEventTransactions(data).slice(0, 5);
  }

  // Devnet: Enhanced Transactions (legacy) — satu-satunya jalur history
  // ter-parse yang dinyatakan mendukung devnet di dokumentasi saat ini.
  const url =
    `https://devnet.helius-rpc.com/v0/addresses/${encodeURIComponent(address)}/transactions` +
    `?api-key=${encodeURIComponent(apiKey)}&limit=5&sort-order=desc`;
  const data = await fetchJson(url);
  return parseEnhancedTransactions(data).slice(0, 5);
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function formatTimestamp(timestamp: number | null): string {
  if (timestamp === null) return "-";
  return new Date(timestamp * 1000).toISOString();
}

export async function main(argv: string[]): Promise<number> {
  const address = argv[2]?.trim();

  if (!address || argv.length > 3) {
    console.error("Penggunaan: npx tsx src/index.ts <WALLET_ADDRESS>");
    return 1;
  }

  // Validasi format alamat SEBELUM memanggil API apa pun.
  if (!isValidSolanaAddress(address)) {
    console.error(
      `Error: "${address}" bukan alamat publik Solana yang valid ` +
        "(harus base58 dan ter-decode menjadi 32 byte).",
    );
    return 1;
  }

  let apiKey: string;
  let network: SolanaNetwork;
  try {
    apiKey = requireApiKey(process.env.HELIUS_API_KEY);
    network = resolveNetwork(process.env.SOLANA_NETWORK);
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : error}`);
    return 1;
  }

  console.log(`Wallet : ${address}`);
  console.log(`Network: ${network}`);
  console.log("");

  const [balance, assets, transactions] = await Promise.allSettled([
    getSolBalanceLamports(network, apiKey, address),
    getAssets(network, apiKey, address),
    getRecentTransactions(network, apiKey, address),
  ]);

  let exitCode = 0;
  const reportError = (label: string, reason: unknown) => {
    exitCode = 1;
    console.error(
      `Error ${label}: ${reason instanceof Error ? reason.message : reason}`,
    );
  };

  if (balance.status === "fulfilled") {
    console.log(
      `Saldo SOL: ${formatSol(balance.value)} SOL (${balance.value} lamports)`,
    );
  } else {
    reportError("saldo", balance.reason);
  }
  console.log("");

  console.log("Aset (maks. 10 teratas, DAS getAssetsByOwner):");
  if (assets.status === "fulfilled") {
    if (assets.value.length === 0) {
      console.log("  (tidak ada aset)");
    }
    assets.value.forEach((asset, index) => {
      const symbol = asset.symbol ? ` (${asset.symbol})` : "";
      const amount = asset.amount !== null ? ` — jumlah: ${asset.amount}` : "";
      const kind = asset.interface ? ` [${asset.interface}]` : "";
      console.log(`  ${index + 1}. ${asset.name}${symbol}${kind}${amount}`);
      console.log(`     id: ${asset.id}`);
    });
  } else {
    reportError("aset", assets.reason);
  }
  console.log("");

  console.log(
    network === "mainnet"
      ? "5 transaksi terakhir (Parsed Events, pengganti Enhanced Transactions):"
      : "5 transaksi terakhir (Enhanced Transactions):",
  );
  if (transactions.status === "fulfilled") {
    if (transactions.value.length === 0) {
      console.log("  (tidak ada transaksi)");
    }
    transactions.value.forEach((tx, index) => {
      console.log(
        `  ${index + 1}. [${tx.status}] ${tx.type} — ${formatTimestamp(tx.timestamp)}`,
      );
      console.log(`     signature: ${tx.signature}`);
      if (tx.description) console.log(`     ${tx.description}`);
    });
  } else {
    reportError("transaksi", transactions.reason);
  }

  return exitCode;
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
