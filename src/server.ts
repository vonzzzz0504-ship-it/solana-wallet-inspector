import "dotenv/config";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { buildDigest, formatPct, formatUsd, type WalletDigest } from "./digest.js";
import { isValidSolanaAddress } from "./index.js";

/**
 * Server web satu halaman untuk "Dompetku Minggu Ini".
 * Tanpa dependensi tambahan: node:http saja.
 * - GET /                     halaman digest (input alamat wallet)
 * - GET /api/digest?address=  JSON digest
 * - GET /card.svg?address=    kartu ringkasan SVG yang bisa dibagikan
 */

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function renderShareCard(digest: WalletDigest): string {
  const short = `${digest.address.slice(0, 6)}…${digest.address.slice(-6)}`;
  const top = digest.tokens.slice(0, 4);
  const rows = top
    .map((token, i) => {
      const y = 300 + i * 64;
      const riskColor =
        token.risk.level === "tinggi"
          ? "#f87171"
          : token.risk.level === "sedang"
            ? "#fbbf24"
            : "#34d399";
      return `
  <text x="64" y="${y}" font-size="30" fill="#e2e8f0" font-weight="600">${escapeHtml(token.symbol ?? token.name)}</text>
  <text x="1136" y="${y}" font-size="30" fill="#e2e8f0" text-anchor="end">${escapeHtml(formatUsd(token.valueUsd))}</text>
  <text x="64" y="${y + 34}" font-size="22" fill="#94a3b8">${escapeHtml(formatPct(token.priceChange24hPct))} 24 jam</text>
  <text x="1136" y="${y + 34}" font-size="22" fill="${riskColor}" text-anchor="end">risiko ${token.risk.level} ${token.risk.score}/100</text>`;
    })
    .join("");
  const narrative = digest.narrative[0] ?? "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#0f172a"/>
  <rect width="1200" height="8" fill="#14f195"/>
  <text x="64" y="92" font-size="44" fill="#ffffff" font-weight="700" font-family="system-ui, sans-serif">Dompetku Minggu Ini</text>
  <text x="64" y="136" font-size="24" fill="#94a3b8" font-family="system-ui, sans-serif">${escapeHtml(short)} · Solana</text>
  <text x="1136" y="92" font-size="52" fill="#14f195" font-weight="700" text-anchor="end" font-family="system-ui, sans-serif">${escapeHtml(formatUsd(digest.totalValueUsd))}</text>
  <g font-family="system-ui, sans-serif">${rows}
  </g>
  <text x="64" y="566" font-size="22" fill="#cbd5e1" font-family="system-ui, sans-serif">${escapeHtml(narrative.slice(0, 92))}</text>
  <text x="64" y="600" font-size="18" fill="#64748b" font-family="system-ui, sans-serif">Data harga &amp; likuiditas: CoinGecko API · Kepemilikan: Helius DAS</text>
</svg>`;
}

const PAGE = `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dompetku Minggu Ini — Digest Wallet Solana</title>
<style>
  body { font-family: system-ui, sans-serif; background:#0f172a; color:#e2e8f0; margin:0; padding:24px; }
  main { max-width: 760px; margin: 0 auto; }
  h1 { font-size: 2rem; margin-bottom: 4px; }
  .sub { color:#94a3b8; margin-top:0; }
  form { display:flex; gap:8px; margin: 24px 0; }
  input { flex:1; padding:12px; border-radius:10px; border:1px solid #334155; background:#1e293b; color:#fff; font-size:1rem; }
  button { padding:12px 20px; border:0; border-radius:10px; background:#14f195; color:#052e1b; font-weight:700; cursor:pointer; }
  .card { background:#1e293b; border-radius:14px; padding:20px; margin:16px 0; }
  .total { font-size:2.2rem; font-weight:800; color:#14f195; }
  table { width:100%; border-collapse:collapse; }
  td, th { padding:8px 4px; border-bottom:1px solid #334155; text-align:left; vertical-align:top; }
  .tinggi { color:#f87171; } .sedang { color:#fbbf24; } .rendah { color:#34d399; }
  .flags { color:#94a3b8; font-size:.85rem; }
  footer { color:#64748b; font-size:.85rem; margin-top:32px; }
  a { color:#14f195; }
</style>
</head>
<body>
<main>
  <h1>Dompetku Minggu Ini</h1>
  <p class="sub">Tempel alamat wallet Solana, dapat ringkasan bahasa manusia:
  nilai dompet, token long-tail yang kamu pegang, dan bendera risikonya.</p>
  <form id="form">
    <input id="address" placeholder="Alamat wallet Solana (base58)" autocomplete="off" required>
    <button type="submit">Buat digest</button>
  </form>
  <p class="sub">Belum punya alamat untuk dicoba?
    <a href="#" id="example">Pakai wallet contoh</a> — dompet kecil berisi
    token long-tail dan NFT.</p>
  <div id="result"></div>
  <footer>Data harga, likuiditas &amp; keamanan token:
    <a href="https://www.coingecko.com/en/api" rel="noopener">CoinGecko API</a> ·
    Kepemilikan &amp; transaksi: Helius. Bukan nasihat keuangan.</footer>
</main>
<script>
const form = document.getElementById('form');
const result = document.getElementById('result');
document.getElementById('example').addEventListener('click', (event) => {
  event.preventDefault();
  document.getElementById('address').value =
    'M2mx93ekt1fmXSVkTrUL9xVFHkmME8HTUi5Cyc5aF7K';
  form.requestSubmit();
});
const usd = (v) => v === null ? '-' : '$' + v.toLocaleString('id-ID', {
  minimumFractionDigits: Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 1 ? 2 : 4,
  maximumFractionDigits: Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 1 ? 2 : 4});
const pct = (v) => v === null ? '-' : (v > 0 ? '+' : '') + v.toFixed(1).replace('.', ',') + '%';
const preset = new URLSearchParams(location.search).get('address');
if (preset) {
  document.getElementById('address').value = preset;
  setTimeout(() => form.requestSubmit(), 50);
}
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const address = document.getElementById('address').value.trim();
  result.innerHTML = '<div class="card">Mengambil data dompet…</div>';
  try {
    const response = await fetch('/api/digest?address=' + encodeURIComponent(address));
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Gagal membuat digest.');
    const rows = data.tokens.slice(0, 10).map((t) =>
      '<tr><td><strong>' + (t.symbol || t.name) + '</strong>' +
      (t.risk.flags.length ? '<div class="flags">' + t.risk.flags.join('; ') + '</div>' : '') +
      '</td><td>' + usd(t.valueUsd) + '<div class="flags">' + pct(t.priceChange24hPct) + ' 24j</div></td>' +
      '<td class="' + t.risk.level + '">risiko ' + t.risk.level + '<div class="flags">' + t.risk.score + '/100</div></td></tr>'
    ).join('');
    result.innerHTML =
      '<div class="card"><div class="total">' + usd(data.totalValueUsd) + '</div>' +
      data.narrative.map((line) => '<p>' + line + '</p>').join('') +
      (data.warnings.length ? '<p class="flags">' + data.warnings.join(' ') + '</p>' : '') +
      '<p><button type="button" id="copy">Salin ringkasan</button> ' +
      '<a href="/card.svg?address=' + encodeURIComponent(address) + '" target="_blank" rel="noopener">Buka kartu ringkasan (SVG)</a></p>' +
      '<img alt="Kartu ringkasan Dompetku Minggu Ini" style="width:100%;border-radius:12px" src="/card.svg?address=' + encodeURIComponent(address) + '"></div>' +
      (rows ? '<div class="card"><table><tr><th>Token</th><th>Nilai</th><th>Risiko</th></tr>' + rows + '</table></div>' : '');
    const copy = document.getElementById('copy');
    if (copy) copy.addEventListener('click', async () => {
      await navigator.clipboard.writeText(
        'Dompetku Minggu Ini\\n' + data.narrative.join('\\n') +
        '\\nData harga & likuiditas: CoinGecko API');
      copy.textContent = 'Tersalin';
    });
  } catch (error) {
    result.innerHTML = '<div class="card">Error: ' + error.message + '</div>';
  }
});
</script>
</body>
</html>`;

export function createDigestServer() {
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (url.pathname === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(PAGE);
        return;
      }
      if (url.pathname === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (url.pathname === "/api/digest" || url.pathname === "/card.svg") {
        const address = url.searchParams.get("address")?.trim() ?? "";
        if (!isValidSolanaAddress(address)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              error:
                "Alamat wallet tidak valid (harus base58, ter-decode 32 byte).",
            }),
          );
          return;
        }
        const digest = await buildDigest(address);
        if (url.pathname === "/card.svg") {
          res.writeHead(200, { "Content-Type": "image/svg+xml" });
          res.end(renderShareCard(digest));
        } else {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(digest));
        }
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Tidak ditemukan." }));
    } catch (error) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  });
}

const isDirectRun =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  const port = Number(process.env.PORT ?? 3000);
  createDigestServer().listen(port, () => {
    console.log(`Dompetku Minggu Ini jalan di http://localhost:${port}`);
  });
}
