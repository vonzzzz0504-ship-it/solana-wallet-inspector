# Dompetku Minggu Ini — solana-wallet-inspector

**Tempel alamat wallet Solana, dapat ringkasan bahasa manusia.**
Digest mingguan berbahasa Indonesia untuk pemegang token long-tail:
nilai total dompet, token yang dipegang beserta harga dan likuiditasnya,
bendera risiko per token (likuiditas tipis, mint/freeze authority masih
aktif, konsentrasi holder, pool sangat baru), ringkasan aktivitas terakhir,
dan kartu ringkasan SVG yang bisa dibagikan.

Dibangun untuk **Long Tail Hackathon (Superteam × CoinGecko)**, track
Consumer Apps. Pengguna sasarannya ritel Indonesia pemula yang memegang
token-token long-tail Solana dan tidak membaca dashboard trader berbahasa
Inggris.

Demo statis (digest contoh terekam, berlabel jelas):
<https://vonzzzz0504-ship-it.github.io/solana-wallet-inspector/>

![Digest web Dompetku Minggu Ini](docs/screenshots/digest-web.png)

![Kartu ringkasan untuk dibagikan](docs/screenshots/share-card.png)

## Yang dibangun sejak 1 Desember 2026 (jendela hackathon)

Repo ini dimulai 12 Desember 2026 sebagai CLI pemeriksa wallet
(`src/index.ts`: saldo SOL, aset DAS, 5 transaksi terakhir via Helius).
Fitur hackathon yang dibangun di atasnya, semuanya baru:

- `src/coingecko.ts` — klien CoinGecko Onchain API (mode Analyst/pro,
  demo, dan fallback keyless GeckoTerminal) + mesin skor risiko token
  0–100 dengan alasan berbahasa Indonesia.
- `src/digest.ts` — penyusun digest: kepemilikan fungible dari Helius DAS
  diperkaya harga/likuiditas/keamanan CoinGecko, diurutkan dari nilai
  terbesar, diringkas jadi narasi Bahasa Indonesia. Jalan sebagai CLI.
- `src/server.ts` — web satu halaman (tanpa dependensi tambahan):
  `GET /` halaman digest, `GET /api/digest?address=...` JSON,
  `GET /card.svg?address=...` kartu ringkasan untuk dibagikan.
- `test/digest.test.ts` — tes unit parsing CoinGecko, skor risiko,
  dan kartu share dengan data mock.

## How CoinGecko API is used

Data CoinGecko adalah inti produk — setiap harga, likuiditas, dan sinyal
risiko di digest berasal dari CoinGecko Onchain API (network `solana`):

| Endpoint | Dipakai untuk |
| --- | --- |
| `GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | Harga USD SOL + semua token dompet dalam batch (maks. 30 mint/panggilan), total likuiditas, volume 24 jam, perubahan harga 24 jam dan umur pool teratas |
| `GET /onchain/networks/solana/tokens/{address}/info` | GT Score, jumlah holder, konsentrasi top-10 holder, mint/freeze authority, indikasi honeypot (10 token bernilai terbesar) |

Mode akses: kunci Analyst hackathon memakai
`https://pro-api.coingecko.com/api/v3` + header `x-cg-pro-api-key`
(`COINGECKO_API_TIER=pro`); kunci demo memakai `api.coingecko.com` +
`x-cg-demo-api-key`; tanpa kunci, aplikasi jatuh ke API publik
GeckoTerminal (bentuk JSON sama, rate limit rendah) dan memberi label
mode demo di UI agar juri tetap bisa mencoba. Data CoinGecko diatribusikan
di halaman web, kartu share, dan keluaran CLI.

## How Solana is used

- Kepemilikan token & NFT dibaca dari chain Solana via Helius DAS
  `getAssetsByOwner` (`displayOptions.showFungible: true`).
- Saldo SOL via JSON-RPC `getBalance`; aktivitas terakhir via Helius
  Parsed Events (mainnet) / Enhanced Transactions (devnet).
- Alamat wallet divalidasi sebagai public key Solana (base58, 32 byte)
  sebelum panggilan API apa pun. Aplikasi hanya membaca data publik —
  tidak menghubungkan wallet, tidak menandatangani transaksi.

## Instalasi & konfigurasi

```bash
npm install
cp .env.example .env   # lalu isi kunci asli di .env (jangan di-commit)
```

```dotenv
HELIUS_API_KEY=your_api_key_here
SOLANA_NETWORK=mainnet
COINGECKO_API_KEY=your_api_key_here
COINGECKO_API_TIER=pro
PORT=3000
```

- `HELIUS_API_KEY` — wajib, dari [dashboard Helius](https://dashboard.helius.dev).
- `SOLANA_NETWORK` — `devnet` (default) atau `mainnet`.
- `COINGECKO_API_KEY` — kunci CoinGecko (Analyst = tier `pro`).
  Kosong/placeholder = mode demo keyless.
- File `.env` diabaikan `.gitignore`; jangan pernah commit kunci asli.

## Menjalankan

```bash
npm run serve                          # web di http://localhost:3000
npx tsx src/digest.ts <WALLET_ADDRESS> # digest di terminal
npx tsx src/index.ts <WALLET_ADDRESS>  # CLI pemeriksa wallet asli
```

## Verifikasi

```bash
npm test            # tes unit: validasi alamat, parsing Helius & CoinGecko, skor risiko
npx tsc --noEmit    # cek tipe TypeScript
```

## Catatan endpoint Helius (dokumentasi diperiksa 2026-12-12)

Sumber: <https://www.helius.dev/docs/llms.txt>

- **Saldo** — JSON-RPC `getBalance`, `result.value` lamports → SOL.
- **Aset** — DAS `getAssetsByOwner`; `showFungible` wajib `true` agar
  token SPL/Token-2022 tampil.
- **Transaksi** — Enhanced Transactions kini *legacy*; penggantinya
  **Parsed Events** (mainnet: `POST /v1/parsed-events/transaction-history`;
  devnet tetap Enhanced Transactions, retensi 2 minggu).

Bukan nasihat keuangan. Skor risiko adalah ringkasan sinyal data publik,
bukan jaminan keamanan token.
