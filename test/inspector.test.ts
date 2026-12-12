import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatSol,
  isValidSolanaAddress,
  lamportsToSol,
  parseAssets,
  parseEnhancedTransactions,
  parseParsedEventTransactions,
  requireApiKey,
  resolveNetwork,
} from "../src/index.js";

describe("validasi alamat Solana", () => {
  it("menerima alamat base58 32 byte yang valid", () => {
    // System Program & contoh wallet dari dokumentasi Helius.
    assert.equal(isValidSolanaAddress("11111111111111111111111111111111"), true);
    assert.equal(
      isValidSolanaAddress("83astBRguLMdt2h5U1Tpdq5tjFoJ6noeGwaY3mDLVcri"),
      true,
    );
    assert.equal(
      isValidSolanaAddress("M2mx93ekt1fmXSVkTrUL9xVFHkmME8HTUi5Cyc5aF7K"),
      true,
    );
  });

  it("menolak alamat tidak valid sebelum API dipanggil", () => {
    assert.equal(isValidSolanaAddress(""), false);
    assert.equal(isValidSolanaAddress("bukan-alamat"), false);
    // Karakter '0', 'O', 'I', 'l' tidak ada di alfabet base58.
    assert.equal(
      isValidSolanaAddress("0OIl1111111111111111111111111111"),
      false,
    );
    assert.equal(isValidSolanaAddress("1111111111111111111111111111111"), false);
  });
});

describe("konversi lamports", () => {
  it("mengonversi lamports ke SOL", () => {
    assert.equal(lamportsToSol(1_000_000_000), 1);
    assert.equal(lamportsToSol(1_500_000_000), 1.5);
    assert.equal(formatSol(0), "0");
    assert.equal(formatSol(1_500_000_000), "1.5");
    assert.equal(formatSol(123_456_789), "0.123456789");
  });
});

describe("parsing respons DAS getAssetsByOwner (mock)", () => {
  it("mengambil maksimal 10 item dengan nama, simbol, dan jumlah", () => {
    const mock = {
      total: 12,
      limit: 10,
      page: 1,
      items: Array.from({ length: 12 }, (_, i) => ({
        interface: i === 0 ? "FungibleToken" : "V1_NFT",
        id: `Asset${i}1111111111111111111111111111111`,
        content: {
          metadata: {
            name: i === 0 ? "USD Coin" : `NFT #${i}`,
            symbol: i === 0 ? "USDC" : "NFT",
          },
        },
        token_info:
          i === 0 ? { balance: 2_500_000, decimals: 6 } : undefined,
      })),
    };

    const assets = parseAssets(mock);
    assert.equal(assets.length, 10);
    assert.deepEqual(assets[0], {
      id: "Asset01111111111111111111111111111111",
      name: "USD Coin",
      symbol: "USDC",
      interface: "FungibleToken",
      amount: "2.5",
    });
    assert.equal(assets[1]?.amount, null);
  });

  it("mengembalikan array kosong untuk respons rusak", () => {
    assert.deepEqual(parseAssets(null), []);
    assert.deepEqual(parseAssets({ items: "bukan-array" }), []);
  });
});

describe("parsing transaksi (mock)", () => {
  it("Enhanced Transactions: tipe, timestamp, status berhasil/gagal", () => {
    const mock = [
      {
        signature: "sig-sukses",
        type: "TRANSFER",
        description: "A transferred 1 SOL to B",
        timestamp: 1_700_000_000,
        transactionError: null,
      },
      {
        signature: "sig-gagal",
        type: "SWAP",
        description: null,
        timestamp: 1_700_000_100,
        transactionError: { InstructionError: [0, "Custom"] },
      },
    ];

    const txs = parseEnhancedTransactions(mock);
    assert.equal(txs[0]?.status, "berhasil");
    assert.equal(txs[0]?.type, "TRANSFER");
    assert.equal(txs[0]?.timestamp, 1_700_000_000);
    assert.equal(txs[1]?.status, "gagal");
  });

  it("Parsed Events: summary.type, blockTime, status dari transactionStatus/error", () => {
    const mock = {
      data: [
        {
          signature: "sig-sukses",
          parserStatus: "OK",
          parsed: {
            blockTime: 1_700_000_000,
            transactionStatus: "OK",
            summary: { type: "swap", description: "swapped SOL via Jupiter" },
          },
        },
        {
          signature: "sig-gagal",
          parserStatus: "OK",
          parsed: {
            blockTime: 1_700_000_100,
            transactionStatus: "ERROR",
            error: { InstructionError: [0, "Custom"] },
            summary: null,
            instructions: [
              {
                programName: "system",
                instructionName: "transfer",
                summary: { type: "transfer", description: "..." },
              },
            ],
          },
        },
      ],
      paginationToken: "abc",
    };

    const txs = parseParsedEventTransactions(mock);
    assert.equal(txs.length, 2);
    assert.equal(txs[0]?.status, "berhasil");
    assert.equal(txs[0]?.type, "swap");
    assert.equal(txs[1]?.status, "gagal");
    // summary null -> tipe diambil dari instruksi pertama yang ter-parse.
    assert.equal(txs[1]?.type, "transfer");
  });
});

describe("konfigurasi lingkungan", () => {
  it("menolak API key kosong / placeholder", () => {
    assert.throws(() => requireApiKey(undefined), /HELIUS_API_KEY belum diisi/);
    assert.throws(
      () => requireApiKey("your_api_key_here"),
      /HELIUS_API_KEY belum diisi/,
    );
    assert.equal(requireApiKey("  kunci-asli  "), "kunci-asli");
  });

  it("memvalidasi SOLANA_NETWORK", () => {
    assert.equal(resolveNetwork(undefined), "devnet");
    assert.equal(resolveNetwork("devnet"), "devnet");
    assert.equal(resolveNetwork("mainnet-beta"), "mainnet");
    assert.throws(() => resolveNetwork("testnet"), /tidak dikenal/);
  });
});
