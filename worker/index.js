// Cloudflare Worker вашего сайта.
//   Отдаёт сайт из папки site/.
//   POST /api/lead  → пересылает заявку с сайта вам в Telegram.
//   GET  /api/lead  → проверка связи: видит ли Worker токен, бота и чат (сообщений не отправляет).
//   /media/*        → видео кусками: Safari на iPhone без этого может не показать ролик.
//
// Токен бота (BOT_TOKEN) хранится только в Cloudflare: ваш Worker → Settings → Variables and Secrets →
// Add → тип Secret, имя BOT_TOKEN. В код и в чат его не писать.
// Номер чата (CHAT_ID) лежит в wrangler.jsonc, это не секрет.

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/lead') return lead(req, env);
    const res = await env.ASSETS.fetch(req);
    if (url.pathname.startsWith('/media/') && res.status === 200) return withRange(req, res);
    return res;
  },
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data, null, 2), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

async function tg(env, method, body) {
  const r = await fetch('https://api.telegram.org/bot' + env.BOT_TOKEN + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  return r.json().catch(() => ({ ok: false, description: 'HTTP ' + r.status }));
}

async function lead(req, env) {
  if (req.method === 'GET') return check(env);
  if (req.method !== 'POST') return new Response('ok');

  let d;
  try { d = JSON.parse(await req.text()); } catch { return json({ ok: false, error: 'bad json' }, 400); }
  if (!d || typeof d !== 'object') return json({ ok: false, error: 'bad json' }, 400);
  if (d.website) return json({ ok: true }); // скрытое поле-ловушка: его заполняют только боты

  const esc = (s) => String(s ?? '').slice(0, 500).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const phone = String(d.phone ?? '').trim();
  let digits = phone.replace(/\D/g, '');
  if (digits.length === 11 && digits[0] === '8') digits = '7' + digits.slice(1);
  if (digits.length === 10) digits = '7' + digits;
  if (digits.length < 11) return json({ ok: false, error: 'phone' }, 400);

  // Остальные поля формы: lead.js присылает их списком fields [{label, value}]
  const fields = Array.isArray(d.fields) ? d.fields.slice(0, 30) : [];
  let page = '';
  try { const u = new URL(d.page); page = u.pathname + u.search; } catch {}

  const lines = [
    '📩 <b>Новая заявка</b>' + (d.form ? ' · ' + esc(d.form) : ''),
    '',
    '<b>' + (esc(d.name) || 'Без имени') + '</b>',
    '📞 ' + esc(phone) + '  ·  <a href="https://wa.me/' + digits + '">WhatsApp</a>',
    ...fields.filter((f) => f && String(f.value ?? '').trim()).map((f) => {
      const label = esc(f.label).trim();
      return '• ' + label + (/[?:]$/.test(label) ? ' ' : ': ') + '<b>' + esc(f.value) + '</b>';
    }),
    '',
    page ? 'Страница: ' + esc(page) : '',
  ].filter((l, i, a) => !(l === '' && (i === a.length - 1 || a[i - 1] === '')));

  if (!env.BOT_TOKEN || !env.CHAT_ID) {
    console.log('Не настроено: BOT_TOKEN', Boolean(env.BOT_TOKEN), 'CHAT_ID', Boolean(env.CHAT_ID));
    return json({ ok: false, error: 'not configured' }, 500);
  }
  let r;
  try {
    r = await tg(env, 'sendMessage', { chat_id: env.CHAT_ID, text: lines.join('\n'), parse_mode: 'HTML', disable_web_page_preview: true });
  } catch (e) {
    console.log('Telegram недоступен', String(e));
    return json({ ok: false, error: 'telegram unreachable' }, 502);
  }
  if (!r.ok) console.log('Ошибка Telegram', r.description);
  return json({ ok: r.ok }, r.ok ? 200 : 502);
}

// Проверка связи: откройте https://<ваш сайт>/api/lead в браузере.
async function check(env) {
  const out = { ok: false };
  out.bot_token = env.BOT_TOKEN ? 'есть' : 'нет: добавьте секрет BOT_TOKEN в Cloudflare (Settings → Variables and Secrets)';
  out.chat_id = env.CHAT_ID || 'нет: впишите CHAT_ID в wrangler.jsonc';
  if (!env.BOT_TOKEN) return json(out);

  const me = await tg(env, 'getMe');
  out.bot = me.ok ? '@' + me.result.username : 'ошибка: ' + me.description;
  if (!me.ok) return json(out);

  if (env.CHAT_ID) {
    const chat = await tg(env, 'getChat', { chat_id: env.CHAT_ID });
    out.chat = chat.ok ? (chat.result.title || [chat.result.first_name, chat.result.last_name].filter(Boolean).join(' ')) + ' (' + chat.result.type + ')' : 'ошибка: ' + chat.description;
    if (!chat.ok && chat.parameters && chat.parameters.migrate_to_chat_id) out.new_chat_id = String(chat.parameters.migrate_to_chat_id);
    out.ok = chat.ok;
    return json(out);
  }

  // CHAT_ID ещё нет: показываем чаты, которые недавно писали боту, чтобы взять из них номер.
  const up = await tg(env, 'getUpdates', { limit: 50 });
  const chats = new Map();
  for (const u of (up.ok ? up.result : [])) {
    const m = u.message || u.edited_message || u.channel_post || u.my_chat_member || (u.callback_query && u.callback_query.message);
    const c = m && m.chat;
    if (c) chats.set(String(c.id), { chat_id: String(c.id), name: c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || '', type: c.type });
  }
  out.chats = [...chats.values()];
  out.hint = out.chats.length
    ? 'Скопируйте chat_id нужного чата и попросите Claude вписать его в wrangler.jsonc'
    : 'Напишите своему боту /start (или добавьте бота в группу и напишите там) и обновите эту страницу';
  return json(out);
}

export async function withRange(req, res) {
  const headers = new Headers(res.headers);
  headers.set('Accept-Ranges', 'bytes');
  const range = req.headers.get('Range');
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!m || (m[1] === '' && m[2] === '')) return new Response(res.body, { status: 200, headers });

  const buf = await res.arrayBuffer();
  const size = buf.byteLength;
  let start, end;
  if (m[1] === '') { start = Math.max(0, size - Number(m[2])); end = size - 1; } // последние N байт
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (start >= size || start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes' } });
  }
  headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(buf.slice(start, end + 1), { status: 206, headers });
}
