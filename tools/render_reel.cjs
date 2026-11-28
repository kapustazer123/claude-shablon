// Сборка ролика: снимает страницу reels/<слаг>.html кадр за кадром и склеивает MP4 со звуком.
//   node tools/render_reel.cjs primer-yarkiy                 → reels/out/primer-yarkiy.mp4
//   node tools/render_reel.cjs primer-yarkiy --frames        → по кадру на сцену + лист со всеми кадрами
//   node tools/render_reel.cjs primer-yarkiy --frames 1,5,10 → кадры на этих секундах
//   node tools/render_reel.cjs primer-yarkiy --check         → текст за краем кадра, в зоне кнопки рекламы, висячие предлоги
// Кадры: reels/out/frames/<слаг>-<секунда>.jpg и reels/out/frames/<слаг>-sheet.jpg.
// Звук: reels/<слаг>.cues.json → tools/sound.py (музыка и звуки кодом); или свой файл reels/<слаг>.mp3 / .wav / .m4a;
//       иначе тишина. Громкость выравнивается под Instagram (−14 LUFS).
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

let chromium;
try { ({ chromium } = require('playwright')); } catch (e) {
  console.log('Нет Playwright. Установите: npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}

const ROOT = path.join(__dirname, '..');
const REELS = path.join(ROOT, 'reels');
const OUT = path.join(REELS, 'out');
const FPS = 30;
const args = process.argv.slice(2);
const fi = args.indexOf('--frames');
const framesArg = fi >= 0 ? (args[fi + 1] && /^[\d.,]+$/.test(args[fi + 1]) ? args[fi + 1] : 'auto') : null;
const CHECK = args.includes('--check');
const ids = args.filter((a, i) => !a.startsWith('--') && !(fi >= 0 && i === fi + 1 && framesArg !== 'auto')).map((a) => a.replace(/\.html$/, '').replace(/^reels\//, ''));
if (!ids.length) { console.log('Укажите ролик: node tools/render_reel.cjs <слаг> (файл reels/<слаг>.html)'); process.exit(2); }

// Выполняется в браузере: ищет проблемы с текстом в видимых сценах.
function inspect(o) {
  const SHORT = new Set(['и', 'в', 'во', 'на', 'а', 'с', 'со', 'к', 'ко', 'о', 'об', 'по', 'за', 'не', 'ни', 'из', 'от', 'до', 'под', 'над', 'для', 'без', 'у', 'но', 'или', 'что', 'как', 'при', 'про', 'я', '—', '–', '-', '+']);
  const UNIT = /^(₸|тг|тенге|\$|млн|тыс|%|мин|минут|сек|час|часа|часов|дней|дня|лет|года|шт|кг|км)/i;
  const out = [], boxes = [];
  const W = o.w, H = o.h, tall = H / W > 1.6;
  document.querySelectorAll('.sc *').forEach((el) => {
    const sc = el.closest('[data-in]');
    if (!sc || sc.style.visibility !== 'visible' || el.closest('svg, [data-check-skip], [aria-hidden="true"]')) return;
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || !el.getClientRects().length) return;
    let turned = false; // повёрнутый текст: строки по высоте не сравниваем
    for (let a = el; a; a = a.parentElement) {
      const st = getComputedStyle(a);
      if (+st.opacity < 0.2) return;
      const m = st.transform.match(/^matrix\(([^)]+)\)/);
      if (m) { const v = m[1].split(',').map(Number); if (Math.abs(v[1]) > 0.01 || Math.abs(v[2]) > 0.01) turned = true; }
    }
    const fs = parseFloat(cs.fontSize), pad = fs * 0.18; // поля шрифта над и под буквами
    const words = [];
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = tw.nextNode())) {
      const re = /[^\s ]+/g; let m;
      while ((m = re.exec(n.textContent))) {
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        const rs = r.getClientRects(); if (!rs.length) continue;
        words.push({ w: m[0], top: rs[0].top, bottom: rs[rs.length - 1].bottom, left: rs[0].left, right: rs[rs.length - 1].right });
      }
    }
    if (!words.length) return;
    const name = '«' + el.textContent.trim().replace(/\s+/g, ' ').slice(0, 40) + '»';
    boxes.push({ el, sc, name, turned, l: Math.min(...words.map((x) => x.left)), r: Math.max(...words.map((x) => x.right)),
      t: Math.min(...words.map((x) => x.top)) + pad, b: Math.max(...words.map((x) => x.bottom)) - pad });
    const far = words.find((x) => x.right > W + 1 || x.left < -1 || x.top < -1 || x.bottom > H + 1);
    if (far) out.push(['err', name + ': текст за краем кадра («' + far.w + '»)']);
    if (tall && !el.closest('[data-safe-skip]')) {
      if (words.some((x) => x.bottom - pad > 1250 && x.top < H)) out.push(['warn', name + ': ниже 1250 px, там подпись и кнопка рекламы']);
      if (words.some((x) => x.top + pad < 270 && x.bottom > 0)) out.push(['warn', name + ': выше 270 px, там имя аккаунта']);
    }
    if (!far && !el.closest('[data-safe-skip]') && words.some((x) => x.left < 60 || x.right > W - 60)) out.push(['warn', name + ': ближе 60 px к краю кадра (поля 90 px)']);
    if (fs < 36) out.push(['warn', name + ': мелкий текст ' + Math.round(fs) + ' px, с телефона читать трудно (лучше от 40)']);
    if (turned) return;
    const lines = [];
    words.forEach((x) => { const l = lines[lines.length - 1]; if (l && Math.abs(l.top - x.top) < 8) l.words.push(x.w); else lines.push({ top: x.top, words: [x.w] }); });
    lines.forEach((l, i) => {
      if (i === lines.length - 1) return;
      const raw = l.words[l.words.length - 1];
      const last = raw.toLowerCase().replace(/[«»"(),.:;!?]/g, '');
      if (SHORT.has(last)) out.push(['err', name + ': строка кончается на «' + last + '» (нужен неразрывный пробел &nbsp;)']);
      if (/^[≈~$]?\d[\d  ]*$/.test(last) && UNIT.test(lines[i + 1].words[0])) out.push(['err', name + ': «' + last + '» оторвано от «' + lines[i + 1].words[0] + '»']);
    });
  });
  // Текст наезжает на другой текст в той же сцене
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.sc !== b.sc || a.turned || b.turned || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    const w = Math.min(a.r, b.r) - Math.max(a.l, b.l), h = Math.min(a.b, b.b) - Math.max(a.t, b.t);
    if (w > 6 && h > 6) out.push(['err', a.name + ' наезжает на ' + b.name]);
  }
  return out;
}

async function sheet(browser, files, file, w, h) {
  const cols = Math.min(4, files.length), rows = Math.ceil(files.length / cols);
  const cw = 270, ch = Math.round(cw * h / w);
  const p = await browser.newPage({ viewport: { width: cols * cw + (cols + 1) * 12, height: rows * (ch + 40) + 12 } });
  await p.setContent('<body style="margin:0;background:#222;font:16px system-ui;color:#ddd;display:grid;grid-template-columns:repeat(' + cols + ',' + cw + 'px);gap:12px;padding:12px">' +
    files.map((f) => '<div><img src="data:image/jpeg;base64,' + fs.readFileSync(f.path).toString('base64') + '" style="width:' + cw + 'px;height:' + ch + 'px;display:block;border-radius:6px"><div style="padding:6px 2px">' + f.label + '</div></div>').join('') + '</body>');
  await p.waitForLoadState('load');
  await p.screenshot({ path: file, type: 'jpeg', quality: 85 });
  await p.close();
}

(async () => {
  fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
  const browser = await chromium.launch();
  let bad = false;
  for (const id of ids) {
    const html = path.join(REELS, id + '.html');
    if (!fs.existsSync(html)) { console.log('Нет файла reels/' + id + '.html'); bad = true; continue; }
    const pg = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
    const errs = [];
    pg.on('pageerror', (e) => errs.push(e.message));
    pg.on('requestfailed', (r) => { if (r.url().startsWith('file:')) errs.push('нет файла ' + decodeURIComponent(r.url().replace('file://', ''))); });
    await pg.goto('file://' + html);
    const size = await pg.evaluate(() => window.SIZE || { w: 1080, h: 1920 });
    if (size.w !== 1080 || size.h !== 1920) { await pg.setViewportSize({ width: size.w, height: size.h }); }
    await pg.evaluate(() => document.fonts.ready);
    await pg.evaluate(() => window.ready);
    await pg.waitForTimeout(300);
    const dur = await pg.evaluate(() => window.DURATION);
    const scenes = await pg.evaluate(() => window.SCENES || []);
    const hasSeek = await pg.evaluate(() => typeof window.seek === 'function');
    if (!dur || !hasSeek) {
      console.log(id + ': нет data-dur у <body> или не подключён engine.js'); bad = true; await pg.close(); continue;
    }

    if (CHECK) {
      const found = new Map();
      for (const [i, s] of scenes.entries()) {
        for (const t of [s.in + (s.out - s.in) * 0.7, s.out - 0.15]) {
          if (t <= s.in || t >= dur) continue;
          await pg.evaluate((t) => seek(t), t);
          for (const [kind, text] of await pg.evaluate(inspect, size)) {
            const key = kind + '|' + text;
            if (!found.has(key)) found.set(key, 'сцена ' + (i + 1) + ' (' + t.toFixed(1) + ' с)');
          }
        }
      }
      // Переходы: если сцена появляется анимацией (wipe и т.п.), предыдущая должна держаться до конца перехода
      const cuts = await pg.evaluate(() => {
        const sc = [...document.querySelectorAll('.sc[data-in]')];
        const res = [];
        sc.forEach((s, i) => {
          const a = s.getAnimations().find((x) => x.effect && x.effect.target === s);
          if (!a) return;
          const t = a.effect.getComputedTiming();
          const end = (t.delay + t.activeDuration) / 1000;
          const start = +s.dataset.in;
          const prev = sc.filter((p) => p !== s && +p.dataset.in < start && +p.dataset.out > start - 0.01);
          if (!prev.length) res.push({ i: i + 1, start, end, prevOut: null });
          else if (Math.max(...prev.map((p) => +p.dataset.out)) < end - 0.01) res.push({ i: i + 1, start, end, prevOut: Math.max(...prev.map((p) => +p.dataset.out)) });
        });
        return res;
      });
      for (const c of cuts) {
        if (c.start === 0) continue;
        found.set('err|переход в сцену ' + c.i + ' идёт до ' + c.end.toFixed(2) + ' с, а предыдущая сцена ' + (c.prevOut == null ? 'уже закончилась' : 'кончается на ' + c.prevOut + ' с') + ': посреди перехода будет пустой фон. Поставьте предыдущей data-out не меньше ' + c.end.toFixed(2), 'сцена ' + c.i);
      }
      const list = [...found.entries()];
      const e = list.filter(([k]) => k.startsWith('err|')), w = list.filter(([k]) => k.startsWith('warn|'));
      console.log(id + ': ' + (e.length || w.length ? '' : 'чисто') + (errs.length ? ' ошибки страницы: ' + errs.join('; ') : ''));
      if (e.length) { console.log('  Исправить:'); e.forEach(([k, at]) => console.log('    [' + at + '] ' + k.slice(4))); bad = true; }
      if (w.length) { console.log('  Проверить глазами:'); w.forEach(([k, at]) => console.log('    [' + at + '] ' + k.slice(5))); }
      if (!framesArg) { await pg.close(); continue; }
    }

    if (framesArg) {
      const times = framesArg === 'auto'
        ? [...new Set(scenes.map((s) => +(s.in + (s.out - s.in) * 0.7).toFixed(1)))].filter((t) => t < dur).sort((a, b) => a - b)
        : framesArg.split(',').map(Number);
      const files = [];
      for (const t of times.length ? times : [0, dur / 2, dur - 0.5]) {
        await pg.evaluate((t) => seek(t), t);
        await pg.waitForTimeout(30);
        const f = path.join(OUT, 'frames', id + '-' + t + '.jpg');
        await pg.screenshot({ path: f, type: 'jpeg', quality: 85 });
        files.push({ path: f, label: t + ' с' });
      }
      const sh = path.join(OUT, 'frames', id + '-sheet.jpg');
      await sheet(browser, files, sh, size.w, size.h);
      console.log(id + ': кадры ' + files.map((f) => path.relative(ROOT, f.path)).join(', '));
      console.log(id + ': лист со всеми кадрами ' + path.relative(ROOT, sh) + (errs.length ? '  ошибки: ' + errs.join('; ') : ''));
      await pg.close();
      continue;
    }

    // Звук
    let audio = null;
    const cues = path.join(REELS, id + '.cues.json');
    if (fs.existsSync(cues)) {
      const wav = path.join(OUT, id + '.wav');
      const r = spawnSync('python3', [path.join(ROOT, 'tools/sound.py'), cues, wav], { encoding: 'utf8' });
      if (r.status !== 0) { console.log('Звук не собрался:', (r.stderr || '').trim().split('\n').slice(-3).join(' ')); bad = true; }
      else audio = wav;
    } else {
      audio = ['mp3', 'wav', 'm4a', 'aac'].map((x) => path.join(REELS, id + '.' + x)).find((f) => fs.existsSync(f)) || null;
    }

    const out = path.join(OUT, id + '.mp4');
    const ain = audio ? ['-i', audio] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];
    const af = audio ? ['-af', 'loudnorm=I=-14:TP=-1.5:LRA=11,afade=t=out:st=' + Math.max(0, dur - 0.6).toFixed(2) + ':d=0.6'] : [];
    const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
      ...ain, '-map', '0:v', '-map', '1:a', '-t', String(dur),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-profile:v', 'high',
      ...af, '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
    const n = Math.round(dur * FPS);
    const t0 = Date.now();
    for (let i = 0; i < n; i++) {
      await pg.evaluate((t) => seek(t), i / FPS);
      const buf = await pg.screenshot({ type: 'jpeg', quality: 92 });
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
      if (i && i % (FPS * 5) === 0) console.log('  ' + id + ': ' + Math.round((i / n) * 100) + '%');
    }
    ff.stdin.end();
    const code = await new Promise((r) => ff.on('close', r));
    if (code !== 0) { console.log(id + ': ffmpeg не собрал видео'); bad = true; }
    else {
      const mb = (fs.statSync(out).size / 1048576).toFixed(1);
      console.log('готово ' + path.relative(ROOT, out) + ': ' + size.w + '×' + size.h + ', ' + dur + ' с, ' + mb + ' МБ, звук: ' +
        (audio ? path.relative(ROOT, audio) : 'нет') + ', ' + Math.round((Date.now() - t0) / 1000) + ' с' + (errs.length ? '  ошибки: ' + errs.join('; ') : ''));
    }
    await pg.close();
  }
  await browser.close();
  process.exit(bad ? 1 : 0);
})();
