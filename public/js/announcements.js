(function () {
  const SEEN_KEY = 'rp_seen_announcements';
  const AUTO_HIDE_MS = 5000;

  function getSeen() {
    try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'); } catch (_) { return []; }
  }

  function isSeen(id) {
    return getSeen().indexOf(id) !== -1;
  }

  function markSeen(id) {
    try {
      let seen = getSeen();
      if (seen.indexOf(id) === -1) {
        seen.push(id);
        if (seen.length > 50) seen = seen.slice(-50);
        localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
      }
    } catch (_) {}
  }

  function playBeep() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.18, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.6);
      osc.onended = () => { try { ctx.close(); } catch (_) {} };
    } catch (_) {}
  }

  function showBanner(ann) {
    if (!ann || !ann.id || isSeen(ann.id)) return;
    markSeen(ann.id);

    playBeep();

    let el = document.getElementById('ann-banner');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ann-banner';
      el.className = 'ann-banner';
      el.innerHTML = '<div class="ann-label">AVISO</div><div class="ann-msg"></div><button class="ann-close" onclick="this.parentElement.classList.remove(\'show\')">×</button>';
      document.body.appendChild(el);
    }
    el.querySelector('.ann-msg').textContent = ann.message;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), AUTO_HIDE_MS);
  }

  function connect() {
    if (!window.EventSource) return;
    const es = new EventSource('/api/announcements/stream');
    es.onmessage = (e) => {
      let ann; try { ann = JSON.parse(e.data); } catch (_) { return; }
      showBanner(ann);
    };
    es.onerror = () => { es.close(); setTimeout(connect, 5000); };
  }

  window.connectAnnouncements = connect;
})();
