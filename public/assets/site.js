(function () {
  var CONFIG = window.LEADPLANE || {};
  var all = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2);
  }
  function stored(store, key) {
    try {
      var v = store.getItem(key);
      if (!v) { v = uid(); store.setItem(key, v); }
      return v;
    } catch (e) { return uid(); }
  }
  var vid = stored(window.localStorage, 'il_vid');
  var sid = stored(window.sessionStorage, 'il_sid');

  var nav = document.querySelector('.nav');
  if (nav) {
    var onScroll = function () { nav.classList.toggle('scrolled', window.scrollY > 8); };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  /* ---------- Scroll reveals ---------- */
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduceMotion && 'IntersectionObserver' in window) {
    var root = document.documentElement;
    var heroAnimated = root.classList.contains('js'); // the home page animates its own hero on load
    var TARGETS = [
      'main h1', 'main h2', '.lede', '.hero .actions', '.hero .fine', '.hero .stage',
      '.sources-lead', '.sources-list',
      '.section-head > p', '.reports-head > p', '.pricing-head > p', '.compare-head > p', '.page-head > p',
      '.feature-copy .body', '.faq-copy .body', '.facts > div', '.tabs .tab', '.more',
      '.problem', '.step', '.built-for span', '.price-controls > *', '.plan', '.enterprise',
      '.panel.vs', '.cost-list li', '.faq-list details', '.ask', '.calc',
      '.closing .wrap > div > p', '.closing .actions', '.demo-card',
      '.page-grid > .panel', '.side > *', '.proof > *',
      '.foot-brand', '.foot-cols > div', '.foot-bottom'
    ].join(',');

    var targets = all(TARGETS).filter(function (el) {
      if (el.closest('.reveal') || el.classList.contains('reveal')) return false;
      if (heroAnimated && el.closest('.hero')) return false;
      return true;
    });

    targets.forEach(function (el) {
      if (/^H[12]$/.test(el.tagName) && el.children.length === 0) {
        var words = el.textContent.trim().split(/\s+/);
        el.setAttribute('aria-label', el.textContent.trim());
        el.innerHTML = words.map(function (w, i) {
          return '<span class="w" aria-hidden="true" style="--wi:' + i + '"><span>' + w.replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }) + '</span></span>';
        }).join(' ');
        el.classList.add('rv-words');
      } else {
        el.classList.add('rv');
      }
    });
    root.classList.add('motion');

    function settle(el) {
      el.classList.remove('rv', 'rv-in');
      el.style.removeProperty('--rv-d');
    }
    var rvObserver = new IntersectionObserver(function (entries) {
      var batch = 0;
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        var el = e.target;
        rvObserver.unobserve(el);
        el.style.setProperty('--rv-d', Math.min(batch++, 6) * 90 + 'ms');
        requestAnimationFrame(function () { el.classList.add('rv-in'); });
        if (el.classList.contains('rv')) {
          el.addEventListener('transitionend', function done(ev) {
            if (ev.target !== el || ev.propertyName !== 'transform') return;
            el.removeEventListener('transitionend', done);
            settle(el);
          });
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -5% 0px' });
    targets.forEach(function (el) { rvObserver.observe(el); });

    var bar = document.createElement('div');
    bar.className = 'scroll-progress';
    bar.setAttribute('aria-hidden', 'true');
    document.body.appendChild(bar);
    var ticking = false;
    function paintBar() {
      var max = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.transform = 'scaleX(' + (max > 0 ? Math.min(1, window.scrollY / max) : 0) + ')';
      ticking = false;
    }
    window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(paintBar); } }, { passive: true });
    window.addEventListener('resize', paintBar);
    paintBar();
  }

  /* ---------- Analytics: page views, clicks, sections reached ---------- */
  var tracking = navigator.doNotTrack !== '1' && window.doNotTrack !== '1' && location.protocol !== 'file:';
  var queue = [];
  var params = new URLSearchParams(location.search);
  var referrer = document.referrer && document.referrer.indexOf(location.origin) !== 0 ? document.referrer : '';

  function track(type, data) {
    if (!tracking) return;
    data = data || {};
    data.type = type;
    data.path = location.pathname;
    queue.push(data);
    if (queue.length >= 20) flush();
  }
  function flush() {
    if (!queue.length) return;
    var body = JSON.stringify({
      vid: vid, sid: sid, path: location.pathname, referrer: referrer,
      viewport: window.innerWidth + 'x' + window.innerHeight,
      utm: { source: params.get('utm_source') || '', medium: params.get('utm_medium') || '', campaign: params.get('utm_campaign') || '' },
      events: queue.splice(0, 50)
    });
    var blob = new Blob([body], { type: 'application/json' });
    if (!(navigator.sendBeacon && navigator.sendBeacon('/api/events', blob))) {
      fetch('/api/events', { method: 'POST', body: body, keepalive: true, headers: { 'Content-Type': 'application/json' } }).catch(function () {});
    }
  }
  setInterval(flush, 5000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(); });
  window.addEventListener('pagehide', flush);

  function sectionOf(el) {
    var s = el.closest('section[id], header, footer, [data-section]');
    if (!s) return '';
    return s.getAttribute('data-section') || s.id || s.tagName.toLowerCase();
  }
  function labelOf(el) {
    var l = el.getAttribute('data-track') || el.getAttribute('aria-label') || el.textContent || '';
    return l.replace(/\s+/g, ' ').trim().slice(0, 80);
  }

  track('pageview');

  document.addEventListener('click', function (e) {
    var el = e.target.closest('a, button, summary, [data-track], [role="button"]');
    if (!el) return;
    var href = el.getAttribute('href') || '';
    track('click', { label: labelOf(el), section: sectionOf(el), target: href.split('?')[0] });
  }, true);

  if ('IntersectionObserver' in window) {
    var seen = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        track('section_view', { section: e.target.id });
        seen.unobserve(e.target);
      });
    }, { threshold: 0.35 });
    all('main section[id], footer[id]').forEach(function (s) { seen.observe(s); });
  }

  window.ilTrack = track;

  if (CONFIG.signupUrl) all('[data-signup]').forEach(function (a) { a.href = CONFIG.signupUrl; });

  /* ---------- Demo call: Calendly popup, contact form as fallback ---------- */
  var calendlyReady = null;
  function loadCalendly() {
    if (calendlyReady) return calendlyReady;
    calendlyReady = new Promise(function (resolve, reject) {
      var css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = 'https://assets.calendly.com/assets/external/widget.css';
      document.head.appendChild(css);
      var s = document.createElement('script');
      s.src = 'https://assets.calendly.com/assets/external/widget.js';
      s.onload = function () { resolve(window.Calendly); };
      s.onerror = reject;
      document.head.appendChild(s);
    });
    return calendlyReady;
  }
  all('[data-demo]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      if (!CONFIG.calendlyUrl) return;
      e.preventDefault();
      loadCalendly()
        .then(function (C) { C.initPopupWidget({ url: CONFIG.calendlyUrl }); })
        .catch(function () { window.open(CONFIG.calendlyUrl, '_blank', 'noopener'); });
    });
  });

  /* ---------- Savings calculators ---------- */
  function inr(n) { return '₹' + Math.round(n).toLocaleString('en-IN'); }
  function inrShort(n) {
    if (n >= 1e7) return '₹' + (n / 1e7).toFixed(n >= 1e8 ? 0 : 1).replace(/\.0$/, '') + ' crore';
    if (n >= 1e5) return '₹' + (n / 1e5).toFixed(n >= 1e6 ? 0 : 1).replace(/\.0$/, '') + ' lakh';
    return inr(n);
  }
  function count(n) { return Math.round(n).toLocaleString('en-IN'); }
  var CALCS = {
    // Assumes Leadplane wins back half the leads that slip through today, at the dealer's own close rate.
    sales: function (v) {
      var won = v.leads * v.slip / 100 * 0.5 * v.close / 100 * v.order;
      var hours = v.people * v.minutes * 26 / 60;
      return {
        revenue: inrShort(won),
        'revenue-sub': inrShort(won * 12) + ' a year',
        hours: count(hours),
        'hours-sub': 'about ' + count(hours / 8) + ' working days, every month'
      };
    },
    service: function (v) {
      var extra = v.units * v.price * Math.max(0, v.after - v.before) / 100;
      var missed = v.missed * 12 * v.visit;
      var hours = v.hours * 52;
      return {
        revenue: inrShort(extra + missed),
        'revenue-sub': inrShort(extra) + ' from renewals, ' + inrShort(missed) + ' from services no longer missed',
        hours: count(hours),
        'hours-sub': 'about ' + count(hours / 8) + ' working days a year'
      };
    }
  };
  all('[data-calc]').forEach(function (box) {
    var calc = CALCS[box.getAttribute('data-calc')];
    var inputs = all('input[name]', box);
    function run() {
      var v = {};
      inputs.forEach(function (i) { v[i.name] = Math.max(0, parseFloat(i.value) || 0); });
      var out = calc(v);
      Object.keys(out).forEach(function (k) { var el = box.querySelector('[data-out="' + k + '"]'); if (el) el.textContent = out[k]; });
    }
    var tracked = false;
    inputs.forEach(function (i) {
      i.addEventListener('input', function () {
        run();
        if (!tracked) { tracked = true; track('click', { label: 'Used savings calculator', section: sectionOf(box) }); }
      });
    });
    run();
  });

  /* ---------- Forms ---------- */
  function prefill(form) {
    ['topic', 'plan', 'role'].forEach(function (k) {
      var v = params.get(k), field = form.elements[k];
      if (!v || !field) return;
      if (field.tagName === 'SELECT' && !all('option', field).some(function (o) { return o.value === v; })) return;
      field.value = v;
    });
    var msg = form.elements.message;
    if (params.get('plan') && msg && !msg.value) {
      msg.value = "I'm interested in the " + params.get('plan') + ' plan' +
        (params.get('billing') === 'yearly' ? ', billed yearly' : ', billed monthly') +
        (params.get('ai') === '1' ? ', with AI analytics' : '') + '.';
    }
  }

  all('form[data-api]').forEach(function (form) {
    var status = form.querySelector('.status-msg');
    var btn = form.querySelector('button[type="submit"]');
    var btnText = btn ? btn.textContent : '';
    prefill(form);
    if (params.get('sent') === '1' && status) { status.className = 'status-msg ok'; status.textContent = form.getAttribute('data-success'); }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!form.reportValidity()) return;
      var data = {};
      new FormData(form).forEach(function (v, k) { data[k] = v; });
      data.vid = vid;
      data.path = location.pathname;
      if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
      status.className = 'status-msg';
      status.textContent = '';

      fetch(form.getAttribute('data-api'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      })
        .then(function (r) { return r.json().catch(function () { return { ok: false }; }); })
        .then(function (res) {
          if (!res.ok) throw new Error(res.error || 'Something went wrong. Please try again.');
          track('click', { label: 'Form sent: ' + (form.getAttribute('data-track') || form.id), section: sectionOf(form) });
          form.reset();
          status.className = 'status-msg ok';
          status.textContent = form.getAttribute('data-success');
        })
        .catch(function (err) {
          status.className = 'status-msg err';
          status.textContent = err.message === 'Failed to fetch' ? "We couldn't reach the server. Check your connection and try again." : err.message;
        })
        .then(function () { if (btn) { btn.disabled = false; btn.textContent = btnText; } });
    });
  });
})();
