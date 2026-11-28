// Готовая отправка заявок с сайта в Telegram (через worker/index.js). Подключение: <script src="/js/lead.js" defer></script>
//
// Форма:
//   <form data-lead="Заявка с сайта">
//     <label>Имя <input name="name" autocomplete="name"></label>
//     <label>Телефон <input name="phone" type="tel" autocomplete="tel" required></label>
//     <label>Что нужно <textarea name="msg"></textarea></label>
//     <input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">  ← ловушка для ботов, спрятать в CSS
//     <button type="submit">Отправить</button>
//     <p data-lead-ok hidden>Спасибо! Скоро свяжемся.</p>
//     <p data-lead-err hidden>Не отправилось. Напишите нам в <a href="https://wa.me/7XXXXXXXXXX">WhatsApp</a>.</p>
//   </form>
//   После отправки прячутся все прямые потомки формы, кроме data-lead-ok, поэтому data-lead-ok кладите прямо в <form>.
//   data-thanks="/spasibo.html" у формы: вместо сообщения перейти на страницу «Спасибо».
//   data-label="Когда удобно" у поля: подпись в заявке (иначе берётся из <label>, placeholder или name).
//
// Квиз: та же форма, вопросы в блоках data-step (виден один за раз), последний шаг с именем и телефоном.
//   <div data-step><p data-q>Что вас интересует?</p> <label><input type="radio" name="what" value="Торт"> Торт</label> …
//     <p data-hint hidden>Выберите вариант</p></div>
//   Выбор radio сам переключает шаг (если в шаге нет кнопки data-next). Кнопка data-next ведёт дальше, data-back назад.
//   В шаге с вариантами ответ обязателен; data-optional у шага разрешает пропустить, data-hint показывается, если не выбрали.
//   [data-progress] пишет «Шаг 2 из 4», у [data-bar] меняется ширина.
//
// Пиксель Meta (если стоит на странице): Lead после отправки, Contact при нажатии на ссылку WhatsApp.
(function () {
  'use strict';
  var track = function (ev) { try { if (window.fbq) window.fbq('track', ev); } catch (e) {} };
  // Чтобы стили сайта (display:flex и т.п.) не показывали спрятанные шаги и сообщения
  var st = document.createElement('style');
  st.textContent = 'form[data-lead] [hidden]{display:none !important}';
  document.head.appendChild(st);

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href*="wa.me"], a[href*="whatsapp.com"]');
    if (a) track('Contact');
  });

  var text = function (el) { return el ? el.textContent.replace(/\s+/g, ' ').trim() : ''; };

  function labelOf(form, el) {
    if (el.dataset.label) return el.dataset.label;
    if (el.type === 'radio' || el.type === 'checkbox') {
      var box = el.closest('[data-step], fieldset');
      var q = box && (box.querySelector('[data-q]') || box.querySelector('legend'));
      if (q) return text(q);
    }
    var l = el.id && form.querySelector('label[for="' + el.id + '"]');
    if (!l) l = el.closest('label');
    if (l) {
      var c = l.cloneNode(true);
      c.querySelectorAll('input, select, textarea').forEach(function (x) { x.remove(); });
      var t = text(c);
      if (t) return t;
    }
    return el.placeholder || el.name;
  }

  function formatPhone(v) {
    var d = v.replace(/\D/g, '');
    if (d.length === 11 && (d[0] === '8' || d[0] === '7')) d = '7' + d.slice(1);
    else if (d.length === 10) d = '7' + d;
    else return v.trim();
    return '+7 (' + d.slice(1, 4) + ') ' + d.slice(4, 7) + '-' + d.slice(7, 9) + '-' + d.slice(9, 11);
  }

  document.querySelectorAll('form[data-lead]').forEach(function (form) {
    var ok = form.querySelector('[data-lead-ok]');
    var err = form.querySelector('[data-lead-err]');
    var steps = [].slice.call(form.querySelectorAll('[data-step]'));
    var cur = 0;

    form.querySelectorAll('input[type="tel"], input[name="phone"]').forEach(function (p) {
      p.addEventListener('blur', function () { p.value = formatPhone(p.value); });
    });

    function show(i) {
      cur = Math.max(0, Math.min(i, steps.length - 1));
      steps.forEach(function (s, j) { s.hidden = j !== cur; });
      form.querySelectorAll('[data-progress]').forEach(function (p) { p.textContent = 'Шаг ' + (cur + 1) + ' из ' + steps.length; });
      form.querySelectorAll('[data-bar]').forEach(function (b) { b.style.width = ((cur + 1) / steps.length) * 100 + '%'; });
      form.querySelectorAll('[data-back]').forEach(function (b) { b.hidden = cur === 0; });
    }

    function stepValid(s) {
      var fields = [].slice.call(s.querySelectorAll('input, select, textarea'));
      for (var i = 0; i < fields.length; i++) {
        if (!fields[i].checkValidity()) { fields[i].reportValidity(); return false; }
      }
      var choices = s.querySelectorAll('input[type="radio"], input[type="checkbox"]');
      if (choices.length && !s.hasAttribute('data-optional') && !s.querySelector('input:checked')) {
        var hint = s.querySelector('[data-hint]');
        if (hint) hint.hidden = false;
        return false;
      }
      return true;
    }

    if (steps.length) {
      show(0);
      form.addEventListener('click', function (e) {
        if (e.target.closest('[data-next]')) { e.preventDefault(); if (stepValid(steps[cur])) show(cur + 1); }
        if (e.target.closest('[data-back]')) { e.preventDefault(); show(cur - 1); }
      });
      // click, а не change: после «Назад» тот же ответ можно выбрать снова, и квиз пойдёт дальше
      form.addEventListener('click', function (e) {
        var r = e.target.closest && e.target.closest('input[type="radio"]');
        var s = r && r.closest('[data-step]');
        if (s && s === steps[cur] && cur < steps.length - 1 && !s.querySelector('[data-next]')) {
          setTimeout(function () { show(cur + 1); }, 250);
        }
      });
    }

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (steps.length && !stepValid(steps[cur])) return;
      if (err) err.hidden = true;

      var data = { name: '', phone: '', fields: [], form: form.dataset.lead || '', page: location.href };
      var seen = {};
      [].slice.call(form.elements).forEach(function (el) {
        if (!el.name || el.disabled || el.type === 'submit' || el.type === 'button') return;
        if ((el.type === 'radio' || el.type === 'checkbox') && !el.checked) return;
        var v = String(el.value || '').trim();
        if (el.name === 'website') { data.website = v; return; }
        if (el.name === 'name' || el.name === 'phone') { data[el.name] = v; return; }
        if (!v) return;
        if (seen[el.name]) { seen[el.name].value += ', ' + v; return; }
        seen[el.name] = { label: labelOf(form, el), value: v };
        data.fields.push(seen[el.name]);
      });

      var phone = form.querySelector('[name="phone"]');
      if (data.phone.replace(/\D/g, '').length < 10) {
        if (phone) { phone.setCustomValidity('Проверьте номер: нужно 10 цифр после +7'); phone.reportValidity(); phone.setCustomValidity(''); }
        return;
      }

      var btn = form.querySelector('[type="submit"]');
      var label = btn && btn.textContent;
      if (btn) { btn.disabled = true; btn.textContent = 'Отправляем…'; }
      try {
        var r = await fetch('/api/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        track('Lead');
        if (form.dataset.thanks) { location.href = form.dataset.thanks; return; }
        [].slice.call(form.children).forEach(function (c) { if (c !== ok) c.hidden = true; });
        if (ok) ok.hidden = false;
      } catch (x) {
        if (err) err.hidden = false;
        else alert('Не получилось отправить. Попробуйте ещё раз или напишите нам.');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = label; }
      }
    });
  });
})();
