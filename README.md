# solana-wallet-inspector

CLI TypeScript untuk memeriksa wallet Solana via Helius API: saldo SOL,
daftar token/aset (DAS API `getAssetsByOwner`, maks. 10 item), dan
5 transaksi terakhir (tipe, timestamp, status berhasil/gagal).

## Instalasi

```bash
npm install
```

## Konfigurasi `.env`

Salin contoh konfigurasi, lalu isi API key dari
[dashboard Helius](https://dashboard.helius.dev):

```bash
cp .env.example .env
```

```dotenv
HELIUS_API_KEY=your_api_key_here
SOLANA_NETWORK=devnet
```

- `HELIUS_API_KEY` — wajib; placeholder `your_api_key_here` akan ditolak.
- `SOLANA_NETWORK` — `devnet` (default) atau `mainnet` (`mainnet-beta` juga diterima).

File `.env` sudah diabaikan oleh `.gitignore` — jangan commit API key asli.

## Menjalankan

```bash
npx tsx src/index.ts <WALLET_ADDRESS>
```

Contoh (System Program, hanya untuk uji format):

```bash
npx tsx src/index.ts 11111111111111111111111111111111
```

Alamat divalidasi dulu (base58, ter-decode menjadi 32 byte) sebelum API
dipanggil. Alamat tidak valid atau API key belum diisi menghasilkan pesan
error yang jelas dan exit code 1.

## Verifikasi

```bash
npm test            # tes unit: validasi alamat & parsing respons mock
npx tsc --noEmit    # cek tipe TypeScript
```

## Catatan endpoint (dokumentasi Helius, diperiksa 2026-12-12)

Sumber: <https://www.helius.dev/docs/llms.txt>

- **Saldo** — JSON-RPC `getBalance` ke
  `https://{devnet|mainnet}.helius-rpc.com/?api-key=...`,
  hasil `result.value` dalam lamports dikonversi ke SOL.
- **Aset** — DAS API JSON-RPC `getAssetsByOwner` dengan
  `displayOptions.showFungible: true` agar token SPL/Token-2022 ikut
  tampil (default-nya `false`), `page: 1`, `limit: 10`.
- **Transaksi** — Enhanced Transactions API kini berstatus
  *legacy / maintenance mode*; penggantinya adalah **Parsed Events**.
  Dokumentasi Parsed Events hanya menyebut host mainnet, jadi:
  - `mainnet`: `POST /v1/parsed-events/transaction-history`
    dengan body `{ address, limit: 5, sortOrder: "desc", commitment: "confirmed" }`.
  - `devnet`: `GET /v0/addresses/{address}/transactions?limit=5&sort-order=desc`
    (Enhanced Transactions), karena jalur itulah yang dinyatakan
    mendukung devnet (retensi 2 minggu).
