/* Icônes de l'application : un « G » sur fond encre, avec la frise de dix segments qui sert de progression dans l'app.
   Écrit icons/icon-180.png (iPhone, carré plein : iOS arrondit lui-même), icon-192.png, icon-512.png, icon-maskable-512.png (zone sûre de 80 %). */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const dir = __dirname;
const out = path.join(dir, 'icons');
fs.mkdirSync(out, { recursive: true });
const fontCss = fs.readFileSync(path.join(dir, 'off', 'fonts.css'), 'utf8');
const SPEC = [['icon-180.png', 180, false], ['icon-192.png', 192, false], ['icon-512.png', 512, false], ['icon-maskable-512.png', 512, true]];
const withBar = !process.argv.includes('--plain');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent('<!doctype html><meta charset="utf-8"><style>' + fontCss + '</style><body style="margin:0"><span style="font:600 40px \'Instrument Sans\'">G</span></body>');
  await page.evaluate(() => document.fonts.load('600 100px "Instrument Sans"'));
  await page.evaluate(() => document.fonts.ready);
  const ok = await page.evaluate(() => document.fonts.check('600 100px "Instrument Sans"'));
  if (!ok) throw new Error('police Instrument Sans non chargée');
  for (const [name, size, maskable] of SPEC) {
    const data = await page.evaluate(({ size, maskable, withBar }) => {
      const c = document.createElement('canvas'); c.width = c.height = size;
      const x = c.getContext('2d');
      x.fillStyle = '#101216'; x.fillRect(0, 0, size, size);
      const k = maskable ? 0.8 : 1;                                   // zone sûre : tout le dessin tient dans 80 % du carré
      const gh = size * 0.47 * k, gap = size * 0.085 * k;             // hauteur de la lettre, espace sous la lettre
      const barH = withBar ? size * 0.034 * k : 0, barW = size * 0.42 * k, sg = size * 0.011 * k;
      const total = gh + (withBar ? gap + barH : 0), top = (size - total) / 2;
      // lettre : mesurée pour être centrée sur ses vrais contours
      const probe = 200; x.font = '600 ' + probe + 'px "Instrument Sans"';
      const m0 = x.measureText('G'), h0 = m0.actualBoundingBoxAscent + m0.actualBoundingBoxDescent;
      const fs = probe * gh / h0; x.font = '600 ' + fs + 'px "Instrument Sans"';
      const m = x.measureText('G'), w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
      x.fillStyle = '#F6F7F9'; x.textBaseline = 'alphabetic';
      x.fillText('G', (size - w) / 2 + m.actualBoundingBoxLeft, top + m.actualBoundingBoxAscent);
      if (withBar) {
        const sw = (barW - 9 * sg) / 10, y = top + gh + gap, x0 = (size - barW) / 2;
        for (let i = 0; i < 10; i++) {
          x.fillStyle = i < 8 ? '#52C98A' : '#3A404B';
          const r = barH / 2, xx = x0 + i * (sw + sg);
          x.beginPath(); x.moveTo(xx + r, y); x.arcTo(xx + sw, y, xx + sw, y + barH, r); x.arcTo(xx + sw, y + barH, xx, y + barH, r); x.arcTo(xx, y + barH, xx, y, r); x.arcTo(xx, y, xx + sw, y, r); x.closePath(); x.fill();
        }
      }
      return c.toDataURL('image/png').split(',')[1];
    }, { size, maskable, withBar });
    fs.writeFileSync(path.join(out, name), Buffer.from(data, 'base64'));
    console.log('écrit icons/' + name, size + '×' + size, fs.statSync(path.join(out, name)).size, 'octets');
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
