#!/usr/bin/env node
/**
 * Disposable local HTTP fixture server for ClipLens verification.
 *
 * Serves:
 *   GET /health        -> { ok: true, pid, port }
 *   GET /fixture.html  -> deterministic <img>, <canvas>, and <video> fixtures
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEMO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../demo-video/page');

const argv = process.argv.slice(2);
function getArg(flag, fallback = null) {
  const idx = argv.indexOf(flag);
  return idx !== -1 && idx + 1 < argv.length ? argv[idx + 1] : fallback;
}

const requestedPort = Number.parseInt(getArg('--port', '0'), 10) || 0;

const FIXTURE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>ClipLens Verification Fixture</title>
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 24px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
        background: #f8fafc;
        color: #0f172a;
      }
      .grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(460px, 1fr));
        gap: 24px;
        max-width: 1080px;
      }
      section {
        background: #ffffff;
        border: 1px solid #cbd5e1;
        border-radius: 12px;
        padding: 16px;
      }
      h2 {
        margin: 0 0 12px;
        font-size: 14px;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: #475569;
      }
      img, canvas, video {
        display: block;
        border: 1px solid #94a3b8;
        background: #ffffff;
      }
      #outside-area {
        margin-top: 20px;
        padding: 14px 18px;
        border: 1px dashed #94a3b8;
        border-radius: 8px;
        background: #ffffff;
        font-size: 14px;
        color: #334155;
      }
    </style>
  </head>
  <body>
    <h1 style="margin:0 0 16px;font-size:20px;">ClipLens Verification Fixture</h1>
    <div class="grid">
      <section>
        <h2>Primary Image Fixture (Path A)</h2>
        <img id="fixture-img-en" alt="Primary OCR fixture" width="480" height="160" />
      </section>
      <section>
        <h2>Secondary Image Fixture (Replacement)</h2>
        <img id="fixture-img-second" alt="Secondary OCR fixture" width="480" height="160" />
      </section>
      <section>
        <h2>Canvas ROI Fixture (Non-img target)</h2>
        <canvas id="fixture-canvas-roi" width="480" height="160"></canvas>
      </section>
      <section id="fixture-video-wrap">
        <h2>Video Frame Fixture (Canvas MediaStream)</h2>
        <video id="fixture-video" width="480" height="200" muted playsinline autoplay></video>
      </section>
    </div>
    <div id="outside-area" data-testid="outside-area">
      Outside neutral area — clicking here must not dismiss an active ClipLens overlay.
    </div>

    <script>
      function renderTextCard(canvas, lines, bg = '#ffffff', fg = '#0f172a') {
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = fg;
        ctx.font = '700 34px Arial, Helvetica, sans-serif';
        ctx.textBaseline = 'middle';
        const step = canvas.height / (lines.length + 1);
        lines.forEach((line, idx) => {
          ctx.fillText(line, 28, step * (idx + 1));
        });
      }

      // 1. Primary <img>
      const c1 = document.createElement('canvas');
      c1.width = 960;
      c1.height = 320;
      const ctx1 = c1.getContext('2d');
      ctx1.fillStyle = '#ffffff';
      ctx1.fillRect(0, 0, c1.width, c1.height);
      ctx1.fillStyle = '#111827';
      ctx1.font = '700 68px Arial, Helvetica, sans-serif';
      ctx1.textBaseline = 'middle';
      ctx1.fillText('CLIPLENS VERIFY', 52, 110);
      ctx1.fillText('HELLO WORLD', 52, 220);
      document.getElementById('fixture-img-en').src = c1.toDataURL('image/png');

      // 2. Secondary <img>
      const c2 = document.createElement('canvas');
      c2.width = 960;
      c2.height = 320;
      const ctx2 = c2.getContext('2d');
      ctx2.fillStyle = '#ffffff';
      ctx2.fillRect(0, 0, c2.width, c2.height);
      ctx2.fillStyle = '#111827';
      ctx2.font = '700 68px Arial, Helvetica, sans-serif';
      ctx2.textBaseline = 'middle';
      ctx2.fillText('SECOND IMAGE', 52, 110);
      ctx2.fillText('REPLACE TEST', 52, 220);
      document.getElementById('fixture-img-second').src = c2.toDataURL('image/png');

      // 3. Canvas ROI fixture
      const roiCanvas = document.getElementById('fixture-canvas-roi');
      renderTextCard(roiCanvas, ['ROI CAPTURE TARGET', 'CANVAS REGION 2026']);

      // 4. Live <video> fed by canvas MediaStream
      const videoSourceCanvas = document.createElement('canvas');
      videoSourceCanvas.width = 960;
      videoSourceCanvas.height = 400;
      let frameCount = 0;
      function drawVideoFrame() {
        frameCount += 1;
        const vctx = videoSourceCanvas.getContext('2d');
        vctx.fillStyle = '#ffffff';
        vctx.fillRect(0, 0, videoSourceCanvas.width, videoSourceCanvas.height);
        vctx.fillStyle = '#0f172a';
        vctx.font = '700 64px Arial, Helvetica, sans-serif';
        vctx.textBaseline = 'middle';
        vctx.fillText('PAUSED VIDEO FRAME', 56, 140);
        vctx.fillText('LINE TWO OCR TEST', 56, 260);
        vctx.fillStyle = '#94a3b8';
        vctx.font = '600 22px monospace';
        vctx.fillText('F:' + String(frameCount % 9999).padStart(4, '0'), 820, 372);
      }
      drawVideoFrame();
      setInterval(drawVideoFrame, 250);

      const videoEl = document.getElementById('fixture-video');
      if (typeof videoSourceCanvas.captureStream === 'function') {
        videoEl.srcObject = videoSourceCanvas.captureStream(10);
        videoEl.play().catch(() => {});
      }

      window.__cliplensFixtureReady = true;
    </script>
  </body>
</html>
`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');

  if (url.pathname === '/health') {
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : requestedPort;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, pid: process.pid, port }));
    return;
  }

  if ((url.pathname === '/fixture.html' && url.searchParams.get('demo') === '1') || url.pathname === '/demo.html' || url.pathname === '/demo/Inter.ttf') {
    const file = path.join(DEMO_DIR, url.pathname !== '/demo/Inter.ttf' ? 'live-demo.html' : 'Inter.ttf');
    if (fs.existsSync(file)) {
      res.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html; charset=utf-8' : 'font/ttf' });
      res.end(fs.readFileSync(file));
      return;
    }
  }

  if (url.pathname === '/' || url.pathname === '/fixture.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(FIXTURE_HTML);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
});

server.listen(requestedPort, '127.0.0.1', () => {
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : requestedPort;
  process.stdout.write(JSON.stringify({ ready: true, port, pid: process.pid }) + '\n');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  });
}
