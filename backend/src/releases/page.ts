import qrcode from 'qrcode-generator';

import type { ReleaseEntry } from './store';

// The public download page, served by the Worker itself as one self-contained HTML document
// (no external asset). Layout: a navy bar with the CASLA logo, a hero with the app's icon, the
// latest release next to a QR code of the page's own address, the install steps.
// Colours are the mobile app's. Release notes are typed by an admin or taken from commit
// messages, so everything that reaches the markup goes through escapeHtml.

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => ESCAPES[char]!);

const megabytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;

const dateFormat = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Asia/Ho_Chi_Minh',
});
const formatDate = (timestamp: number) => dateFormat.format(new Date(timestamp));

const fileUrl = (entry: ReleaseEntry) => `/app/download/${entry.file}`;

// --- Artwork (all inline, the page loads nothing else) -------------------------------------

// The CASLA logo without the QUARTZ line: the same paths as mobile/assets/brand/casla-logo-white.svg.
const LOGO = `<svg class="logo" viewBox="6.9 9 288.2 85" role="img" aria-label="CASLA"><path fill="#fff" d="M54.7,83.8C49.2,90.7,41.5,94,33.5,94C18.7,94,6.9,82.7,6.9,68.1s11.8-25.9,26.7-25.9c7.9,0,15.7,3.2,21.2,10.2 l-7.6,5.7c-3.2-4.6-8-7.2-13.6-7.2c-8.9,0-17,7.5-17,17.2s8.1,17.2,17,17.2c5.6,0,10.6-2.6,13.8-6.9L54.7,83.8z"/><path fill="#fff" d="M135.8,78.6c3.7,4,8.9,6.7,14.7,6.7c7-0.1,11.9-2.7,11.9-7.4c0-11.1-32-0.4-32-20.6c0-8.9,9.3-14.9,20.6-14.9 c8.2,0,14.9,2.6,19.8,7.6l-6.8,6.1c-4.5-4.4-8.6-5.9-13.4-5.9c-7.6,0-10.4,3.7-10.4,6.7c0,11.2,32,0,32,20.6 c0,10.4-10.5,16.6-21.9,16.6c-7,0-15-2.6-21.3-9.2L135.8,78.6z"/><polygon fill="#fff" points="213.8,84.3 194.3,84.3 194.3,43.3 185.1,43.3 185.1,93 223,93 223,84.3"/><polygon fill="#fff" points="245.3,93 264.9,59.1 284.4,93 295.1,93 264.9,40.6 234.7,93"/><polygon fill="#C39C56" points="71.8,93 91.4,59.1 110.9,93 121.6,93 91.4,40.6 61.2,93"/><path fill="#C39C56" d="M91.4,38.1c1.2-7.7,4.6-12.1,11.3-14.5C96.1,21.1,92.6,16.7,91.4,9c-1.2,7.6-4.7,12.1-11.5,14.5 C86.7,25.9,90.3,30.5,91.4,38.1z"/></svg>`;

// The app's own mark (mobile/assets/brand/casla-kiemke-mark.svg): the open "A" inside four gold
// scanner corners, CASLA's star above it. On a 512 x 512 canvas.
const MARK_SHAPES =
  '<path fill="#C39C56" d="M134 144H190V162H152V198H134ZM378 144V198H360V162H322V144ZM378 368H322V350H360V314H378ZM134 368V314H152V350H190V368Z"/>' +
  '<polygon fill="#D8BD95" points="256,116 263,137 284,144 263,151 256,172 249,151 228,144 249,137"/>' +
  '<polygon fill="#fff" points="256,186 342,335 305,335 256,250 207,335 170,335"/>';
const FAVICON = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#04165C"/>${MARK_SHAPES}</svg>`,
)}`;

// The hero's right side: a faint grid that fades out, rings and a gold hairline around the icon.
const HERO_ART = `<svg class="hero-art" viewBox="0 0 420 220" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Biểu tượng ứng dụng CASLA Kiểm Kê">
  <defs>
    <pattern id="grid" width="14" height="14" patternUnits="userSpaceOnUse"><path d="M14 0H0V14" fill="none" stroke="#fff" stroke-opacity=".09"/></pattern>
    <radialGradient id="fade" cx="62%" cy="50%" r="60%"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
    <mask id="gridmask"><rect width="420" height="220" fill="url(#fade)"/></mask>
  </defs>
  <rect width="420" height="220" fill="url(#grid)" mask="url(#gridmask)"/>
  <g fill="none" stroke="#fff">
    <circle cx="260" cy="110" r="62" stroke-opacity=".16"/>
    <circle cx="260" cy="110" r="78" stroke-opacity=".11"/>
    <circle cx="260" cy="110" r="94" stroke-opacity=".07"/>
  </g>
  <path d="M166 110H354" stroke="#C39C56" stroke-opacity=".55"/>
  <rect x="214" y="64" width="92" height="92" rx="20" fill="#0c2272" stroke="#fff" stroke-opacity=".28"/>
  <svg x="214" y="64" width="92" height="92" viewBox="76 76 360 360">${MARK_SHAPES}</svg>
</svg>`;

const icon = (paths: string, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const ICON_DOWNLOAD = icon('<path d="M12 4v11"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/>', 18);
const ICON_PHONE = icon('<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 17.5h2"/>', 14);
const ICON_GUIDE = icon('<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M8 10h8"/><path d="M8 14h5"/>');
const ICON_FILE = icon(
  '<path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7z"/><path d="M14 3v4h4"/><path d="M9 13h6"/><path d="M9 17h4"/>',
  14,
);
const ICON_HISTORY = icon('<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 8v4l3 2"/>');
const ICON_SHIELD = icon('<path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.500 7-10V6z"/><path d="m9 12 2 2 4-4"/>');
const ICON_COPY = icon('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>', 14);
const ICON_CHEVRON = icon('<path d="m6 9 6 6 6-6"/>');

// --- Sections --------------------------------------------------------------------------------

function noteLines(notes: string): string[] {
  return notes
    .split('\n')
    .map((line) => line.replace(/^\s*[-*•]\s*/, '').trim())
    .filter((line) => line.length > 0);
}

function fold(iconSvg: string, title: string, body: string): string {
  return `
      <details class="fold">
        <summary>${iconSvg}<span>${title}</span><span class="chev">${ICON_CHEVRON}</span></summary>
        <div class="fold-body">${body}</div>
      </details>`;
}

function latestHtml(latest: ReleaseEntry): string {
  const lines = noteLines(latest.notes);
  const notes =
    lines.length === 0
      ? ''
      : fold(
          ICON_HISTORY,
          'Có gì mới',
          `<ul class="notes">${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`,
        );
  return `
  <section class="card latest">
    <div class="latest-head">
      <div>
        <p class="eyebrow">Bản mới nhất</p>
        <p class="version">${escapeHtml(latest.version)}</p>
      </div>
      <div class="chips">
        ${latest.mandatory ? '<span class="chip chip-required">Bắt buộc cập nhật</span>' : ''}
        <span class="chip">${ICON_FILE}APK</span>
      </div>
    </div>
    <dl class="facts">
      <div><dt>Build</dt><dd>${latest.build}</dd></div>
      <div><dt>Phát hành</dt><dd>${formatDate(latest.released_at)}</dd></div>
      <div><dt>Dung lượng</dt><dd>${megabytes(latest.size)}</dd></div>
    </dl>
    <a class="button" href="${fileUrl(latest)}" download>${ICON_DOWNLOAD}<span>Tải file cài đặt (APK)</span></a>
    <div class="folds">${notes}${fold(ICON_SHIELD, 'Mã kiểm tra SHA-256', `<p class="hash">${latest.sha256}</p>`)}
    </div>
  </section>`;
}

const EMPTY_HTML = `
  <section class="card latest">
    <p class="eyebrow">Bản mới nhất</p>
    <p class="empty">Chưa có bản cài đặt nào được phát hành. Hãy quay lại sau.</p>
  </section>`;

// A QR code of this page's own address, so a phone can open it from a colleague's screen
// instead of typing it. One short URL: a few hundred modules, drawn as a single SVG path.
function qrSvg(text: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const quiet = 4;
  let path = '';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) path += `M${col + quiet} ${row + quiet}h1v1h-1z`;
    }
  }
  const size = count + quiet * 2;
  return `<svg class="qr" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="Mã QR mở trang tải ứng dụng"><rect width="${size}" height="${size}" fill="#fff"/><path fill="#04165c" d="${path}"/></svg>`;
}

function scanHtml(pageUrl: string): string {
  return `
  <section class="card scan">
    <h2>Mở trên điện thoại</h2>
    ${qrSvg(pageUrl)}
    <p>Dùng camera điện thoại quét mã QR để mở trang này.</p>
    <button type="button" class="ghost" id="copy-link" data-url="${escapeHtml(pageUrl)}" hidden>${ICON_COPY}<span>Sao chép liên kết</span></button>
  </section>`;
}

const STEPS_HTML = `
  <section class="card" id="cach-cai-dat">
    <h2 class="card-title">${ICON_GUIDE}Cách cài đặt</h2>
    <ol class="steps">
      <li><div><strong>Tải file APK</strong><span>Bấm nút tải và chờ tải xong.</span></div></li>
      <li><div><strong>Mở file vừa tải</strong><span>Nếu Android hỏi, cho phép trình duyệt cài ứng dụng từ nguồn này.</span></div></li>
      <li><div><strong>Cài và mở ứng dụng</strong><span>Bấm Cài đặt (hoặc Cập nhật), sau đó mở CASLA Kiểm Kê. Dữ liệu trên máy được giữ nguyên.</span></div></li>
    </ol>
  </section>`;

// Colours are the app's (mobile/lib/src/ui/theme.dart). The app has a light theme only, and so
// does this page. Fonts are the device's own (the page may load nothing): Inter where installed,
// otherwise the system's UI face, which all draw Vietnamese marks well.
const STYLE = `
  :root { color-scheme: light; --navy:#04165c; --heading:#0b1650; --ink:#1b2b5b; --body:#4b5363; --muted:#5b6478; --bg:#f2f4f8; --surface:#fff; --line:#dce1eb; --tile:#e4e9f3; --soft:#f5f7fb; --button:#123594; --button-hover:#0d2a78; --primary:#2b4aa2; --gold:#d8bd95; --error:#b42318; --error-bg:#fdecea;
    --font:Inter,"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,"SF Pro Text",Roboto,"Helvetica Neue",Arial,sans-serif;
    --font-display:Inter,"Segoe UI Variable Display","Segoe UI",system-ui,-apple-system,"SF Pro Display",Roboto,"Helvetica Neue",Arial,sans-serif; }
  * { box-sizing: border-box; }
  html { scroll-behavior:smooth; }
  body { margin:0; font:15px/1.55 var(--font); color:var(--ink); background:var(--bg); -webkit-text-size-adjust:100%; -webkit-font-smoothing:antialiased; text-rendering:optimizeLegibility; }
  h1, h2, p, ul, ol, dl, dd { margin:0; padding:0; }
  h1, h2, .version { font-family:var(--font-display); }
  .wrap { max-width:880px; margin:0 auto; padding:0 20px; }

  .nav { background:var(--navy); }
  .nav .wrap { display:flex; align-items:center; justify-content:space-between; min-height:52px; }
  .logo { display:block; height:24px; width:auto; }
  .nav a { display:inline-flex; align-items:center; gap:8px; padding:8px 0; color:#fff; font-size:13px; font-weight:600; text-decoration:none; }
  .nav a:hover { text-decoration:underline; }

  main.wrap { padding-top:22px; padding-bottom:24px; display:grid; gap:16px; }

  .hero { position:relative; overflow:hidden; display:flex; align-items:center; min-height:212px; padding:36px 32px; border-radius:20px; color:#fff; background:radial-gradient(120% 140% at 78% 50%, #12287a 0, var(--navy) 60%); }
  .hero-art { position:absolute; top:0; right:0; width:420px; max-width:60%; height:100%; }
  .hero-text { position:relative; max-width:56%; }
  .hero .eyebrow { display:flex; align-items:center; gap:6px; color:var(--gold); }
  .hero h1 { margin-top:10px; font-size:42px; line-height:1.15; font-weight:600; letter-spacing:-.015em; }
  .hero-text > p:last-child { margin-top:12px; max-width:300px; color:rgba(255,255,255,.86); }

  .eyebrow { font-size:11px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; color:var(--primary); }
  .columns { display:grid; grid-template-columns:minmax(0,1fr) 262px; gap:16px; align-items:stretch; }
  .card { background:var(--surface); border:1px solid var(--line); border-radius:16px; padding:22px; box-shadow:0 1px 2px rgba(4,22,92,.05); }
  .card-title { display:flex; align-items:center; gap:10px; font-size:17px; font-weight:600; color:var(--heading); }

  .latest { display:grid; gap:14px; align-content:start; }
  .latest-head { display:flex; align-items:center; justify-content:space-between; gap:12px; }
  .version { font-size:34px; line-height:40px; font-weight:600; letter-spacing:-.01em; color:var(--heading); font-variant-numeric:tabular-nums; }
  .chips { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:8px; }
  .chip { display:inline-flex; align-items:center; gap:6px; padding:4px 10px; border:1px solid var(--line); border-radius:8px; background:var(--soft); font-size:12px; font-weight:600; color:var(--ink); white-space:nowrap; }
  .chip-required { border-color:transparent; background:var(--error-bg); color:var(--error); }
  .facts { display:grid; grid-template-columns:1fr 1.6fr 1.3fr; border:1px solid var(--line); border-radius:10px; }
  .facts div { padding:9px 12px; min-width:0; }
  .facts div + div { border-left:1px solid var(--line); }
  .facts dt { font-size:12px; color:var(--muted); }
  .facts dd { font-weight:600; font-variant-numeric:tabular-nums; }

  .button { display:flex; align-items:center; justify-content:center; gap:10px; min-height:48px; padding:10px 16px; border-radius:10px; background:var(--button); color:#fff; font-size:15px; font-weight:600; text-decoration:none; transition:background-color .15s; }
  .button:hover { background:var(--button-hover); }
  .button:active { background:var(--navy); }
  a:focus-visible, summary:focus-visible, button:focus-visible { outline:3px solid var(--primary); outline-offset:2px; }

  .fold { border-top:1px solid var(--line); }
  .fold summary { display:flex; align-items:center; gap:10px; min-height:40px; cursor:pointer; list-style:none; font-size:14px; font-weight:600; }
  .fold summary::-webkit-details-marker { display:none; }
  .fold summary span:first-of-type { flex:1; }
  .chev { display:grid; color:var(--muted); transition:transform .15s; }
  .fold[open] .chev { transform:rotate(180deg); }
  .fold-body { padding:0 0 12px 26px; color:var(--body); }
  .notes { padding-left:18px; }
  .notes li + li { margin-top:4px; }
  .hash { font:12px/1.5 ui-monospace,Consolas,"Roboto Mono",monospace; overflow-wrap:anywhere; }
  .empty { color:var(--muted); }

  .scan { display:grid; gap:12px; justify-items:center; align-content:center; text-align:center; }
  .scan h2 { font-size:17px; font-weight:600; color:var(--heading); }
  .scan p { max-width:200px; font-size:13px; line-height:1.45; color:var(--muted); }
  .qr { width:124px; height:124px; padding:4px; border:1px solid var(--line); border-radius:12px; background:#fff; box-shadow:0 0 0 4px var(--soft); }
  .ghost { display:inline-flex; align-items:center; gap:8px; min-height:34px; padding:6px 14px; border:1px solid var(--line); border-radius:8px; background:var(--surface); color:var(--ink); font:inherit; font-size:13px; font-weight:600; cursor:pointer; }
  .ghost:hover { background:var(--soft); }
  .ghost[hidden] { display:none; }

  .steps { list-style:none; counter-reset:step; display:grid; grid-template-columns:repeat(3,1fr); gap:10px; margin-top:14px; }
  .steps li { counter-increment:step; display:flex; gap:10px; align-items:flex-start; padding:12px; border-radius:10px; background:var(--soft); }
  .steps li::before { content:counter(step); flex:none; display:grid; place-items:center; width:24px; height:24px; border-radius:50%; background:var(--tile); color:var(--ink); font-size:12px; font-weight:600; }
  .steps strong { display:block; font-size:14px; font-weight:600; color:var(--heading); }
  .steps span { display:block; font-size:13px; color:var(--body); }

  footer.wrap { padding-bottom:32px; font-size:12px; color:var(--muted); }

  @media (max-width:720px) {
    .columns { grid-template-columns:minmax(0,1fr); }
    .steps { grid-template-columns:1fr; }
    .hero { min-height:0; padding:28px 22px; }
    .hero h1 { font-size:32px; }
    .hero-text { max-width:none; }
    .hero-art { opacity:.3; max-width:none; }
  }
  @media (max-width:420px) {
    .facts { grid-template-columns:1fr; }
    .facts div + div { border-left:0; border-top:1px solid var(--line); }
    .facts div { display:flex; justify-content:space-between; align-items:baseline; }
  }
  @media (prefers-reduced-motion: reduce) { html { scroll-behavior:auto; } .button, .chev { transition:none; } }
`;

// The page's only script: the "copy link" button, which stays hidden where it cannot work.
const SCRIPT = `
  (function () {
    var button = document.getElementById('copy-link');
    if (!button || !navigator.clipboard) return;
    var label = button.querySelector('span');
    button.hidden = false;
    button.addEventListener('click', function () {
      navigator.clipboard.writeText(button.dataset.url).then(function () {
        label.textContent = 'Đã sao chép';
        setTimeout(function () { label.textContent = 'Sao chép liên kết'; }, 2000);
      });
    });
  })();
`;

/**
 * [pageUrl] is this page's own address, for the QR code and the copy button. [nonce] is the one
 * the Content-Security-Policy header allows for the inline script.
 */
export function downloadPage(releases: ReleaseEntry[], pageUrl: string, nonce: string): string {
  // Only the newest release is offered: older files stay reachable by their own address, unlisted.
  const latest = [...releases].sort((a, b) => b.build - a.build)[0];
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#04165c">
<title>CASLA Kiểm Kê · Tải ứng dụng</title>
<link rel="icon" href="${FAVICON}">
<style>${STYLE}</style>
</head>
<body>
<header class="nav">
  <div class="wrap">${LOGO}<a href="#cach-cai-dat">${ICON_GUIDE}Cách cài đặt</a></div>
</header>
<main class="wrap">
  <section class="hero">
    ${HERO_ART}
    <div class="hero-text">
      <p class="eyebrow">${ICON_PHONE}Android · PDA</p>
      <h1>CASLA Kiểm Kê</h1>
      <p>Kiểm kê tài sản bằng mã QR trên điện thoại Android và thiết bị PDA.</p>
    </div>
  </section>
  <div class="columns">
    ${latest ? latestHtml(latest) : EMPTY_HTML}
    ${scanHtml(pageUrl)}
  </div>
  ${STEPS_HTML}
</main>
<footer class="wrap">CASLA · CASLA Kiểm Kê</footer>
<script nonce="${escapeHtml(nonce)}">${SCRIPT}</script>
</body>
</html>`;
}
