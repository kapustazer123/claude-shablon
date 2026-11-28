// Движок роликов. Подключать последней строкой: <script src="engine.js"></script>
//
// <body data-dur="15">                     длина ролика в секундах; кадр 1080×1920 (9:16)
// <body data-dur="15" data-w="1080" data-h="1350">   4:5 для ленты;  data-w="1920" data-h="1080" для YouTube
//
// Сцена: <div class="sc" data-in="0" data-out="3"> … </div>   видна с 0 до 3 секунды ролика.
// Движение только CSS: animation с задержкой от НАЧАЛА РОЛИКА, а не сцены:
//   <h1 style="animation: up .5s var(--ease) 3.2s both">   появится на 3,2 секунде
// JS-анимации (setTimeout, requestAnimationFrame) не работают: tools/render_reel.cjs снимает кадры через seek(t).
// Видео внутри сцены: <video src="media/x.mp4" data-from="2"></video>  играет с 2-й секунды файла, когда сцена появилась.
// Проверка в браузере: откройте файл с #play в конце адреса, ролик проиграется в реальном времени.
(function () {
  var body = document.body;
  var W = +(body.dataset.w || 1080), H = +(body.dataset.h || 1920);
  document.documentElement.style.setProperty('--w', W + 'px');
  document.documentElement.style.setProperty('--h', H + 'px');
  window.SIZE = { w: W, h: H };
  window.DURATION = +body.dataset.dur;

  var scenes = [].slice.call(document.querySelectorAll('[data-in]'));
  var vids = [].slice.call(document.querySelectorAll('video'));
  vids.forEach(function (v) { v.muted = true; v.preload = 'auto'; v.playsInline = true; });

  window.SCENES = scenes.map(function (s) { return { in: +s.dataset.in, out: +s.dataset.out }; });
  window.ready = Promise.all(vids.map(function (v) {
    return v.readyState >= 2 ? null : new Promise(function (r) { v.addEventListener('loadeddata', r, { once: true }); setTimeout(r, 8000); });
  }));

  window.seek = function (t) {
    scenes.forEach(function (s) { s.style.visibility = t >= +s.dataset.in && t < +s.dataset.out ? 'visible' : 'hidden'; });
    document.getAnimations().forEach(function (a) { a.pause(); a.currentTime = t * 1000; });
    return Promise.all(vids.map(function (v) {
      var sc = v.closest('[data-in]'), a = sc ? +sc.dataset.in : 0, b = sc ? +sc.dataset.out : 1e9;
      if (t < a || t >= b) return null;
      var lt = Math.max(0, +(v.dataset.from || 0) + (t - a));
      if (Math.abs(v.currentTime - lt) < 0.004) return null;
      return new Promise(function (r) { v.addEventListener('seeked', r, { once: true }); setTimeout(r, 2000); v.currentTime = lt; });
    }));
  };

  if (location.hash === '#play') {
    var t0 = performance.now();
    (function loop() { window.seek(((performance.now() - t0) / 1000) % window.DURATION); requestAnimationFrame(loop); })();
  } else {
    window.seek(0);
  }
})();
