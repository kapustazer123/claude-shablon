// Проверка сайта перед показом: снимки экрана и список того, что поправить.
//   node tools/check_site.cjs                 → проверяет site/index.html
//   node tools/check_site.cjs spasibo.html    → другую страницу из site/
//   node tools/check_site.cjs --no-shots      → без снимков
//   node tools/check_site.cjs --og            → ещё и картинка для ссылок site/og.jpg (1200×630, первый экран)
// Снимки: shots/phone.jpg (первый экран телефона), shots/phone-full.jpg (вся страница),
//         shots/desktop.jpg, shots/desktop-full.jpg. Для других страниц с её именем: shots/privacy-phone.jpg и т.д.
// Ширины: 360, 390, 768, 1024, 1440. Все <details>, шаги квиза и сообщения формы раскрыты, анимации выключены.
// Ловит: страница шире экрана, текст за краем, строка кончается на предлог или союз, число оторвано
// от ₸ или единицы, кнопка в две строки, одно слово на последней строке заголовка, битые картинки
// и ссылки на файлы, ошибки в консоли, мелкий текст и маленькие кнопки на телефоне, тяжёлые картинки,
// нет title, description, og-тегов, ссылки на несуществующие страницы, буквы, которых нет в шрифте (₸, ә, ғ, қ…).
// В конце «чисто» или список. Выход 1, если есть ошибки.
const fs = require('fs');
const path = require('path');
const http = require('http');

let chromium;
try { ({ chromium } = require('playwright')); } catch (e) {
  console.log('Нет Playwright. Установите: npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}

const ROOT = path.resolve(__dirname, '..');
const SITE = path.join(ROOT, 'site');
const args = process.argv.slice(2);
const PAGE = args.find((a) => !a.startsWith('--')) || 'index.html';
const SHOTS = !args.includes('--no-shots');
const OG = args.includes('--og');
const PREFIX = PAGE === 'index.html' ? '' : PAGE.replace(/\.html$/, '').replace(/[\/]/g, '-') + '-';
const WIDTHS = [360, 390, 768, 1024, 1440];

const MIME = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg',
  txt: 'text/plain; charset=utf-8', xml: 'application/xml', pdf: 'application/pdf' };

function resolve(urlPath) {
  let p = decodeURIComponent(urlPath.split('?')[0]);
  let f = path.join(SITE, p);
  if (!f.startsWith(SITE)) return null;
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f += '.html';
  return fs.existsSync(f) ? f : null;
}

const server = http.createServer((req, res) => {
  const f = resolve(req.url);
  if (!f) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f).slice(1).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

// Выполняется в браузере: ищет проблемы на текущей ширине.
function inspect() {
  const SHORT = new Set(['и', 'в', 'во', 'на', 'а', 'с', 'со', 'к', 'ко', 'о', 'об', 'обо', 'по', 'за', 'не', 'ни', 'из', 'от', 'до', 'под', 'над',
    'для', 'без', 'у', 'но', 'или', 'что', 'как', 'при', 'про', 'же', 'ли', 'бы', 'вы', 'мы', 'я', '—', '–', '-', '·', '+', '№']);
  const UNIT = /^(₸|тг|тенге|руб|₽|\$|€|млн|млрд|тыс|%|кг|г|км|м|см|мм|л|мл|шт|мин|минут|минуты|час|часа|часов|сек|дн|дней|дня|лет|года|год|раз|раза)(?![\p{L}\d])/iu;
  const err = [], warn = [];
  const vw = innerWidth, phone = vw <= 400;
  const name = (el) => el.localName + ' «' + el.textContent.trim().replace(/\s+/g, ' ').slice(0, 40) + '»';
  const clipped = (el) => {
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      if (getComputedStyle(a).overflowX !== 'visible') return true;
    }
    return false;
  };

  const sw = document.documentElement.scrollWidth;
  if (sw > vw + 1) {
    let culprits = [];
    document.querySelectorAll('body *').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width && r.right > vw + 1 && !clipped(el) && getComputedStyle(el).position !== 'fixed') culprits.push(el);
    });
    culprits = culprits.filter((el) => !culprits.some((o) => o !== el && el.contains(o))).slice(0, 3);
    err.push('страница шире экрана: ' + sw + ' px вместо ' + vw + (culprits.length ? ' (вылезает: ' + culprits.map((c) => c.localName + (c.className && typeof c.className === 'string' ? '.' + c.className.split(' ')[0] : '')).join(', ') + ')' : ''));
  }

  document.querySelectorAll('img').forEach((im) => {
    if (im.complete && im.naturalWidth === 0 && im.getAttribute('src')) err.push('картинка не загрузилась: ' + im.getAttribute('src'));
    else if (im.naturalWidth && im.getBoundingClientRect().width * 2.5 < im.naturalWidth && im.naturalWidth > 1600) warn.push('картинка намного больше, чем нужно (' + im.naturalWidth + ' px): ' + im.getAttribute('src'));
  });

  let small = 0;
  document.querySelectorAll('body *').forEach((el) => {
    if (el.closest('svg, script, style, noscript, [aria-hidden="true"], [data-check-skip]')) return;
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.display === 'inline' || cs.visibility === 'hidden' || +cs.opacity === 0 || !el.getClientRects().length) return;
    if (phone && parseFloat(cs.fontSize) < 13 && small++ < 3) warn.push(name(el) + ': мелкий текст ' + parseFloat(cs.fontSize) + ' px, на телефоне лучше от 14');

    const words = [];
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = tw.nextNode())) {
      if (n.parentElement.closest('svg')) continue;
      const re = /[^\s ]+/g; let m;
      while ((m = re.exec(n.textContent))) {
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        const rects = r.getClientRects(); if (!rects.length) continue;
        words.push({ w: m[0], top: Math.round(rects[0].top), right: rects[rects.length - 1].right });
      }
    }
    if (!words.length) return;
    if (!clipped(el)) { const far = words.find((x) => x.right > vw + 1); if (far) err.push(name(el) + ': текст за краем экрана («' + far.w + '»)'); }

    const lines = [];
    words.forEach((x) => { const l = lines[lines.length - 1]; if (l && Math.abs(l.top - x.top) < 6) l.words.push(x.w); else lines.push({ top: x.top, words: [x.w] }); });
    // Кнопка-призыв: <button>, role=button или ссылка с классом btn/button/cta. Раскрывашки вопросов (aria-expanded, summary) не считаем.
    const isBtn = (el.localName === 'button' || el.getAttribute('role') === 'button' || (el.localName === 'a' && /btn|button|cta/i.test(el.className + '')))
      && !el.hasAttribute('aria-expanded') && !el.closest('summary') && words.length <= 6;
    if (isBtn && phone) {
      const r = el.getBoundingClientRect();
      if (r.height < 40) warn.push(name(el) + ': кнопка ниже 40 px (' + Math.round(r.height) + '), по ней трудно попасть пальцем');
    }
    if (lines.length < 2) return;
    lines.forEach((l, i) => {
      if (i === lines.length - 1) return;
      const raw = l.words[l.words.length - 1];
      const last = raw.toLowerCase().replace(/[«»"„“(),.:;!?]/g, '');
      if (SHORT.has(last) && !/[«»"]/.test(raw)) err.push(name(el) + ': строка кончается на «' + last + '» (поставьте неразрывный пробел)');
      if (/^[≈~$]?\d[\d  .,]*$/.test(last) && UNIT.test(lines[i + 1].words[0])) err.push(name(el) + ': «' + last + '» оторвано от «' + lines[i + 1].words[0] + '»');
    });
    const lastLine = lines[lines.length - 1].words;
    const isHead = /^h[1-3]$/.test(el.localName);
    if ((isHead || isBtn) && lastLine.length === 1 && lastLine[0].replace(/[^\p{L}\d]/gu, '').length <= 7) warn.push(name(el) + ': одно короткое слово «' + lastLine[0] + '» на последней строке');
    if (isBtn) err.push(name(el) + ': кнопка в ' + lines.length + ' строки');
  });
  return { err, warn };
}

function basics() {
  const out = [];
  const meta = (sel) => document.querySelector(sel);
  if (!document.title.trim()) out.push(['err', 'нет <title>']);
  if (!meta('meta[name="viewport"]')) out.push(['err', 'нет <meta name="viewport">: на телефоне сайт будет мелким']);
  if (!document.documentElement.lang) out.push(['warn', 'нет lang="ru" у <html>']);
  if (!meta('meta[name="description"]')) out.push(['warn', 'нет <meta name="description"> (описание в поиске)']);
  if (!meta('meta[property="og:title"]')) out.push(['warn', 'нет og:title (заголовок, когда ссылкой делятся в WhatsApp и Telegram)']);
  if (!meta('meta[property="og:image"]')) out.push(['warn', 'нет og:image (картинка, когда ссылкой делятся)']);
  if (!meta('link[rel~="icon"]')) out.push(['warn', 'нет иконки сайта (favicon)']);
  // Буквы, которых нет в шрифте: браузер молча подставит другой шрифт
  const fams = new Set();
  document.querySelectorAll('body, body *').forEach((el) => { const f = getComputedStyle(el).fontFamily.split(',')[0].trim().replace(/["']/g, ''); if (f) fams.add(f); });
  const ctx = document.createElement('canvas').getContext('2d');
  const generic = new Set(['serif', 'sans-serif', 'monospace', 'system-ui', 'cursive', 'fantasy', '-apple-system', 'ui-sans-serif', 'ui-serif', 'ui-monospace']);
  const text = document.body.innerText;
  for (const f of fams) {
    if (generic.has(f.toLowerCase())) continue;
    const faces = [...document.fonts].filter((ff) => ff.family.replace(/["']/g, '') === f);
    if (!faces.length) continue; // системный шрифт, не наш файл
    if (!faces.some((ff) => ff.status === 'loaded')) { out.push(['warn', 'шрифт «' + f + '» не загрузился (проверьте путь к файлу в @font-face)']); continue; }
    const miss = [];
    for (const ch of '₸әғқңөұүһіӘҒҚҢӨҰҮҺІ') {
      if (!text.includes(ch)) continue;
      ctx.font = '40px "' + f + '", monospace'; const a = ctx.measureText(ch).width;
      ctx.font = '40px "' + f + '", serif'; const b = ctx.measureText(ch).width;
      if (a !== b) miss.push(ch);
    }
    if (miss.length) out.push(['err', 'в шрифте «' + f + '» нет букв ' + miss.join(' ') + ': браузер подставляет другой шрифт (подключите подмножества latin-ext и cyrillic-ext)']);
  }
  // Ссылки на страницы и файлы сайта, которых нет
  const links = [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'))
    .filter((h) => h && !/^(#|mailto:|tel:|https?:|\/\/|javascript:|data:)/i.test(h));
  return { out, links: [...new Set(links)] };
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const pg = await ctx.newPage();
  const errs = new Map(), warns = new Map(), external = new Set();
  const add = (m, text, w) => { if (!m.has(text)) m.set(text, new Set()); m.get(text).add(w); };

  pg.on('pageerror', (e) => add(errs, 'ошибка в скрипте: ' + e.message.split('\n')[0], 'все'));
  pg.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) add(errs, 'ошибка в консоли: ' + m.text().slice(0, 160), 'все'); });
  pg.on('response', (r) => {
    const u = r.url();
    if (u.startsWith(base) && r.status() >= 400 && !/\/api\//.test(u) && !/favicon\.ico$/.test(u)) add(errs, 'файл не найден: /' + u.slice(base.length), 'все');
  });
  pg.on('requestfailed', (r) => { if (!r.url().startsWith(base) && !r.url().startsWith('data:')) external.add(new URL(r.url()).host); });

  if (!resolve('/' + PAGE)) { console.log('Нет файла site/' + PAGE); process.exit(2); }
  await pg.setViewportSize({ width: 1440, height: 900 });
  await pg.goto(base + PAGE, { waitUntil: 'load' });

  const open = async () => {
    await pg.evaluate(async () => {
      document.querySelectorAll('details').forEach((d) => (d.open = true));
      // шаги квиза и сообщения формы тоже проверяем
      document.querySelectorAll('[data-step], [data-lead-ok], [data-lead-err], [data-hint]').forEach((e) => (e.hidden = false));
      document.querySelectorAll('img[loading="lazy"]').forEach((i) => (i.loading = 'eager'));
      for (let y = 0; y < document.body.scrollHeight; y += innerHeight * 0.8) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); }
      scrollTo(0, 0);
      await document.fonts.ready;
    });
    await pg.waitForTimeout(250);
  };
  await open();
  const b0 = await pg.evaluate(basics);
  for (const [kind, text] of b0.out) add(kind === 'err' ? errs : warns, text, 'все');
  for (const h of b0.links) {
    const u = new URL(h, base + PAGE);
    if (u.pathname.startsWith('/api/')) continue;
    if (!resolve(u.pathname)) add(errs, 'ссылка на несуществующую страницу или файл: ' + h, 'все');
  }

  const heights = {};
  for (const w of WIDTHS) {
    await pg.setViewportSize({ width: w, height: w <= 400 ? 844 : 900 });
    await open();
    const r = await pg.evaluate(inspect);
    r.err.forEach((t) => add(errs, t, w));
    r.warn.forEach((t) => add(warns, t, w));
    heights[w] = await pg.evaluate(() => document.documentElement.scrollHeight);
  }

  // Тяжёлые картинки и видео (по файлам в site/)
  const files = await pg.evaluate(() => [...new Set([...document.querySelectorAll('img[src], video[src], source[src], video[poster]')].map((e) => e.getAttribute('src') || e.getAttribute('poster')))]);
  for (const src of files) {
    if (/^(https?:|data:)/.test(src)) continue;
    const f = resolve(new URL(src, base + PAGE).pathname);
    if (!f) continue;
    const kb = Math.round(fs.statSync(f).size / 1024);
    if (/\.(mp4|webm)$/i.test(f)) { if (kb > 8000) add(warns, 'тяжёлое видео ' + (kb / 1024).toFixed(1) + ' МБ: ' + src + ' (сожмите до 720p)', 'все'); }
    else if (kb > 400) add(warns, 'тяжёлая картинка ' + kb + ' КБ: ' + src + ' (сожмите до 300 КБ)', 'все');
  }

  if (SHOTS) {
    fs.mkdirSync(path.join(ROOT, 'shots'), { recursive: true });
    const shot = async (w, h, dsf, file, full) => {
      const c = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dsf, reducedMotion: 'reduce' });
      const p = await c.newPage();
      await p.goto(base + PAGE, { waitUntil: 'load' });
      await p.evaluate(async () => {
        document.querySelectorAll('img[loading="lazy"]').forEach((i) => (i.loading = 'eager'));
        for (let y = 0; y < document.body.scrollHeight; y += innerHeight * 0.8) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); }
        scrollTo(0, 0);
        await document.fonts.ready;
      });
      await p.waitForTimeout(300);
      await p.screenshot({ path: path.join(ROOT, 'shots', PREFIX + file), type: 'jpeg', quality: 85, fullPage: full });
      await c.close();
    };
    await shot(390, 844, 2, 'phone.jpg', false);
    await shot(390, 844, 1, 'phone-full.jpg', true);
    await shot(1440, 900, 1, 'desktop.jpg', false);
    await shot(1440, 900, 1, 'desktop-full.jpg', true);
  }
  if (OG) {
    const c = await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    const p = await c.newPage();
    await p.goto(base + PAGE, { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(SITE, 'og.jpg'), type: 'jpeg', quality: 85 });
    await c.close();
  }

  await browser.close();
  server.close();

  console.log('Страница: site/' + PAGE);
  console.log('Высота: телефон ' + heights[390] + ' px, компьютер ' + heights[1440] + ' px');
  if (SHOTS) console.log('Снимки: ' + ['phone', 'phone-full', 'desktop', 'desktop-full'].map((n) => 'shots/' + PREFIX + n + '.jpg').join(', '));
  if (OG) console.log('Картинка для ссылок: site/og.jpg (1200×630)');
  if (external.size) console.log('Не загрузились внешние файлы (' + [...external].join(', ') + '): в облаке Claude это бывает, проверьте на живом сайте.');
  const print = (m) => { for (const [t, ws] of m) console.log('  [' + [...ws].join(',') + '] ' + t); };
  if (!errs.size && !warns.size) console.log('чисто');
  if (errs.size) { console.log('Исправить (' + errs.size + '):'); print(errs); }
  if (warns.size) { console.log('Советы (' + warns.size + '):'); print(warns); }
  process.exit(errs.size ? 1 : 0);
})();
