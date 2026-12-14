// Play counts from the stats service (/api/summary): an "N plays" badge on each playable
// game's cover, and the total of all games under "Today" in the history timeline.
// Hidden until a number reaches MIN_PLAYS: a small one would make the site look empty.
// Refreshed every minute while the page is visible, every 15 s while the history total is on
// screen (it then counts on from the shown number). Any error leaves things as they are.
const MIN_PLAYS = 10;
const REFRESH_MS = 60_000;
const REFRESH_VISIBLE_MS = 15_000; // while the history total is on screen

function showPlays(games) {
    const format = new Intl.NumberFormat('en');
    for (const el of document.querySelectorAll('[data-plays]')) {
        const plays = games[el.dataset.plays]?.plays;
        if (!Number.isFinite(plays) || plays < MIN_PLAYS) continue;
        el.textContent = `${format.format(plays)} plays`;
        el.hidden = false;
    }
    const total = Object.values(games).reduce((sum, g) => sum + (Number.isFinite(g?.plays) ? g.plays : 0), 0);
    for (const el of document.querySelectorAll('[data-total-plays]')) {
        if (total < MIN_PLAYS) continue;
        el.hidden = false;
        showTotal(el, total, format);
    }
}

// Total in the history: counts up when it scrolls into view. The big part runs fast, then the
// last few numbers tick slowly, one by one, so the end of the count feels earned. A later
// refresh counts on from the shown number. Reduced motion: the number just appears.
const COUNT_HEAD_MS = 1100;
const COUNT_TAIL_MS = [140, 190, 260, 360, 500]; // the slowest steps come last
const counters = new WeakMap();

// Value at `ms` after the start: ease-out from `from` to `to - tail`, then `tail` single steps.
function countAt(from, to, ms) {
    const tail = Math.min(COUNT_TAIL_MS.length, to - from);
    const headTo = to - tail;
    const head = headTo > from ? COUNT_HEAD_MS : 0; // nothing to speed through: go straight to the slow steps
    if (ms < head) {
        const p = 1 - (1 - ms / head) ** 3;
        return Math.floor(from + (headTo - from) * p);
    }
    let left = ms - head;
    let value = headTo;
    for (const step of COUNT_TAIL_MS.slice(COUNT_TAIL_MS.length - tail)) {
        if (left < step) return value;
        left -= step;
        value += 1;
    }
    return to;
}

function showTotal(box, total, format) {
    const num = box.querySelector('[data-count]');
    const text = box.querySelector('[data-count-text]');
    if (!num) return;
    text.textContent = `Played ${format.format(total)} times since it came to the web.`;
    let state = counters.get(box);
    if (!state) {
        state = { shown: 0, target: 0, running: false, seen: false, visible: false, timer: 0 };
        counters.set(box, state);
        // Count when the visitor can see it, not off screen. While it is in view, ask for
        // fresh totals more often so a change shows up as it happens.
        new IntersectionObserver((entries) => {
            state.visible = entries[entries.length - 1].isIntersecting; // not .at(-1): iOS before 15.4 lacks it
            clearInterval(state.timer);
            if (!state.visible) return;
            state.seen = true;
            state.timer = setInterval(() => { if (!document.hidden) loadPlays(); }, REFRESH_VISIBLE_MS);
            run(state, num, format);
        }, { threshold: 0.6 }).observe(box);
    }
    state.target = total;
    if (state.visible) run(state, num, format);
    else if (state.seen && !state.running) {
        // changed while out of view: no animation nobody would see
        state.shown = total;
        num.textContent = format.format(total);
    }
}

function run(state, num, format) {
    if (state.running || state.shown >= state.target) return;
    // reduced motion, or nobody is looking: show the number without counting
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || (state.seen && !state.visible)) {
        state.shown = state.target;
        num.textContent = format.format(state.shown);
        return;
    }
    state.running = true;
    const from = state.shown;
    const to = state.target;
    const start = performance.now();
    const frame = (now) => {
        const value = countAt(from, to, now - start);
        if (value !== state.shown) {
            state.shown = value;
            num.textContent = format.format(value);
        }
        if (value < to) {
            requestAnimationFrame(frame);
        } else {
            state.running = false;
            run(state, num, format); // the total grew while counting
        }
    };
    requestAnimationFrame(frame);
}

// Local dev only: say why the play counts are empty, once, instead of leaving them silently
// hidden. The dev server takes the totals from the live site (vite.config.mjs), so the usual
// cause is that this PC cannot reach https://banglavcweb.org.
let devNoteShown = false;
function devNote(why) {
    if (!LOCAL_DEV || devNoteShown) return;
    devNoteShown = true;
    showNotice({
        id: 'dev-plays',
        level: 'warn',
        lead: 'Dev note:',
        text: `play counts not loaded (${why}). The dev server reads them from https://banglavcweb.org/api/summary: check this PC's internet connection.`,
    });
}

function loadPlays() {
    fetch('/api/summary', { cache: 'no-cache' })
        .then((res) => {
            if (!res.ok) devNote(`/api/summary answered ${res.status}`);
            return res.ok ? res.json() : null;
        })
        .then((data) => {
            if (data?.games) showPlays(data.games);
        })
        .catch((err) => devNote(String(err && err.message || err)));
}

loadPlays();
setInterval(() => {
    if (!document.hidden) loadPlays();
}, REFRESH_MS);
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) loadPlays();
});

// Notices: a small panel that flies up from the bottom for news, alerts and status. To announce
// something, add an entry to NOTICES and deploy:
//   id     unique and never reused (it is what "already seen" is stored under)
//   until  last moment it may show, with a time zone, e.g. '2026-12-10T00:00:00+06:00'
//   level  'success' | 'info' (mint), 'warn' (amber), 'alert' (red; read out at once by screen readers)
//   lead   optional bold start of the line;  text  the rest
//   href + cta  optional link button; newTab opens it in a new tab
//   returning  true: only for visitors who were here before
// Each visitor sees a notice once: it is marked as seen the moment it shows. It stays 8 s, or
// until closed; hovering or focusing it pauses the timer. Only the first open notice shows.
const NOTICES = [
    {
        id: 'community-open-2026-12',
        level: 'success',
        until: '2027-01-08T00:00:00+06:00',
        returning: true,
        lead: 'The community is now open.',
        text: 'Join now.',
        href: 'https://discord.gg/pAqaWZ6S6X',
        cta: 'Join',
        newTab: true,
    },
];
// On a local dev server (npm run dev, start-dev.bat) the notice shows on every load, even
// after it was seen or has run out, so it can be looked at and tuned. Ports are the Docker
// ports (compose.yaml); 19860 is the homepage.
const LOCAL_DEV = ['localhost', '127.0.0.1'].includes(location.hostname) || location.port === '19860';
const NOTICE_DELAY_MS = 1500; // after the first screen has settled, so it never competes with it

function noticeSeen(id, set) {
    if (LOCAL_DEV) return false;
    try {
        if (set) localStorage.setItem(`vc-notice-${id}`, '1');
        else return localStorage.getItem(`vc-notice-${id}`) === '1';
    } catch {
        return false; // storage blocked: the notice may show again on the next visit
    }
}

// "Here before" = the first visit was over 30 minutes ago, so a reload on the first visit does
// not count. Visitors from before this was recorded are known by the keys the page already stored.
const RETURN_AFTER_MS = 30 * 60 * 1000;
function returningVisitor(now) {
    try {
        let first = localStorage.getItem('vc-first-visit');
        if (first === null) {
            const old = localStorage.getItem('vc-stats-id') || localStorage.getItem('vc-notice-dhaka-vc-live-2026-12');
            first = String(old ? 0 : now);
            localStorage.setItem('vc-first-visit', first);
        }
        return now - Number(first) > RETURN_AFTER_MS;
    } catch {
        return false; // storage blocked: cannot tell, so treat as new
    }
}

function pickNotice(list, now, seen, returning) {
    return list.find((n) => (LOCAL_DEV || ((returning || !n.returning) && now < Date.parse(n.until))) && !seen(n.id)) || null;
}

function showNotice(n) {
    noticeSeen(n.id, true);
    const el = document.createElement('div');
    el.className = `toast is-${n.level || 'info'}`;
    el.setAttribute('role', n.level === 'alert' ? 'alert' : 'status');
    const body = document.createElement('p');
    body.className = 'toast-text';
    if (n.lead) {
        const lead = document.createElement('strong');
        lead.textContent = n.lead;
        if (/[\u0980-\u09FF]/.test(n.lead)) lead.lang = 'bn';
        body.append(lead, ' ');
    }
    body.append(n.text);
    el.append(body);
    if (n.href && n.cta) {
        const a = document.createElement('a');
        a.className = 'toast-link';
        a.href = n.href;
        a.textContent = n.cta;
        if (n.newTab) {
            a.target = '_blank';
            a.rel = 'noopener';
        }
        el.append(a);
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Close notification');
    close.textContent = '\u00d7';
    el.append(close);
    const leave = () => {
        document.removeEventListener('keydown', onKey);
        el.classList.remove('is-in');
        setTimeout(() => el.remove(), 600);
    };
    const onKey = (e) => { if (e.key === 'Escape') leave(); };
    close.addEventListener('click', leave);
    document.addEventListener('keydown', onKey);
    // the thin bar along the bottom is the timer: when it has run out, the panel leaves
    el.addEventListener('animationend', (e) => { if (e.animationName === 'toast-time') leave(); });
    // a second panel (the dev note) goes above the first instead of on top of it
    const open = [...document.querySelectorAll('.toast')];
    if (open.length) {
        const lift = open.reduce((sum, t) => sum + t.offsetHeight + 12, 0);
        el.style.bottom = `calc(max(20px, env(safe-area-inset-bottom)) + ${lift}px)`;
    }
    document.body.append(el);
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('is-in')));
}

function startNotices() {
    const now = Date.now();
    const n = pickNotice(NOTICES, now, noticeSeen, returningVisitor(now));
    if (!n) return;
    const go = () => setTimeout(() => showNotice(n), NOTICE_DELAY_MS);
    // a tab in the background would use the notice up unseen: wait until it is on screen
    if (!document.hidden) return go();
    document.addEventListener('visibilitychange', function once() {
        if (document.hidden) return;
        document.removeEventListener('visibilitychange', once);
        go();
    });
}
startNotices();

// On a local dev server (npm run dev) the game cards open the local games, not production.
// Ports are the Docker ports (compose.yaml).
if (LOCAL_DEV) {
    const ports = { classic: 19861, extreme: 19862, dhaka: 19863 };
    for (const a of document.querySelectorAll('a.project[data-game]')) {
        if (ports[a.dataset.game]) a.href = `http://${location.hostname}:${ports[a.dataset.game]}/`;
    }
}

// Phones: the games are swiped sideways (home.css). Keep the dots and arrows in
// step with the card in the middle.
(() => {
    const track = document.querySelector('.projects');
    const dots = [...document.querySelectorAll('.swipe-dots span')];
    const buttons = [...document.querySelectorAll('.swipe-btn')];
    if (!track || !dots.length) return;
    const cards = [...track.children];
    const leftFor = (card) => card.offsetLeft - (track.clientWidth - card.offsetWidth) / 2;
    let current = 0;
    const update = () => {
        const gaps = cards.map((card) => Math.abs(leftFor(card) - track.scrollLeft));
        current = gaps.indexOf(Math.min(...gaps));
        dots.forEach((dot, i) => dot.classList.toggle('is-on', i === current));
        for (const b of buttons) {
            const next = current + Number(b.dataset.swipe);
            b.disabled = next < 0 || next >= cards.length;
        }
    };
    let queued = false;
    track.addEventListener('scroll', () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; update(); });
    }, { passive: true });
    for (const b of buttons) {
        b.addEventListener('click', () => {
            const card = cards[current + Number(b.dataset.swipe)];
            if (!card) return;
            const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            track.scrollTo({ left: leftFor(card), behavior: calm ? 'auto' : 'smooth' });
        });
    }
    window.addEventListener('resize', update);
    update();
})();

// Section bar: mark the link of the section in view (aria-current) while scrolling. A clicked
// link stays marked until the visitor scrolls by hand, so a short section near the end of the
// page is not taken over by the next one. On narrow screens the list scrolls sideways: the
// marked link is kept in view and a faded edge shows that there are more.
(() => {
    const links = [...document.querySelectorAll('.subnav li a[href^="#"]')];
    const items = links
        .map((a) => ({ a, el: document.getElementById(a.getAttribute('href').slice(1)) }))
        .filter((i) => i.el);
    if (!items.length) return;
    const list = links[0].closest('ul');
    const edges = () => {
        list.classList.toggle('more-left', list.scrollLeft > 1);
        list.classList.toggle('more-right', list.scrollLeft < list.scrollWidth - list.clientWidth - 1);
    };
    let pinned = items.find((i) => i.a.hash === location.hash) || null;
    let shown = null;
    const mark = () => {
        let current = pinned;
        if (!current) {
            const page = document.documentElement;
            const atEnd = window.scrollY + window.innerHeight >= page.scrollHeight - 2;
            current = atEnd ? items[items.length - 1]
                : items.filter((i) => i.el.getBoundingClientRect().top <= window.innerHeight * 0.3).pop();
        }
        for (const i of items) {
            if (i === current) i.a.setAttribute('aria-current', 'true');
            else i.a.removeAttribute('aria-current');
        }
        if (current && current !== shown) {
            const a = current.a.getBoundingClientRect();
            const l = list.getBoundingClientRect();
            list.scrollLeft += a.left + a.width / 2 - (l.left + l.width / 2);
        }
        shown = current;
        edges();
    };
    // any in-page link (menu, scroll cue, back to top) and the back button decide the mark anew
    const pin = (hash) => { pinned = items.find((i) => i.a.hash === hash) || null; mark(); };
    document.addEventListener('click', (e) => {
        const a = e.target instanceof Element ? e.target.closest('a[href^="#"]') : null;
        if (a) pin(a.hash);
    });
    window.addEventListener('popstate', () => pin(location.hash));
    const release = () => { pinned = null; };
    for (const type of ['wheel', 'touchstart', 'keydown']) window.addEventListener(type, release, { passive: true });
    // dragging the scrollbar
    window.addEventListener('pointerdown', (e) => { if (e.target === document.documentElement) release(); });
    window.addEventListener('scroll', mark, { passive: true });
    window.addEventListener('resize', mark);
    list.addEventListener('scroll', edges, { passive: true });
    document.fonts?.ready?.then(edges);
    mark();
})();

// Anonymous visit statistics for the private stats dashboard ("Homepage" tab):
// one report when the page opens, one when a game card is clicked. Same rules as
// the game (public/diag.js): no names, no IP addresses stored. Turn off in this
// browser with localStorage['vc-stats-off'] = '1'.
(() => {
    const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
    if (safe(() => localStorage.getItem('vc-stats-off') === '1', false)) return;
    const randomId = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => (b % 36).toString(36)).join('');
    const vid = safe(() => {
        let id = localStorage.getItem('vc-stats-id');
        if (!/^[a-z0-9]{16}$/.test(id || '')) {
            id = randomId(16);
            localStorage.setItem('vc-stats-id', id);
        }
        return id;
    }, null) || randomId(16);
    const sid = randomId(24);
    const report = (events) => safe(() => {
        const body = JSON.stringify({ v: 1, game: 'home', sid, vid, events });
        const queued = navigator.sendBeacon && navigator.sendBeacon('/__stats', new Blob([body], { type: 'text/plain' }));
        if (!queued) fetch('/__stats', { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {});
    });
    const utmLabels = () => {
        // Campaign labels from the link (?utm_source=...), sent as short text only.
        try {
            const q = new URLSearchParams(location.search);
            const s = q.get('utm_source') || '';
            const m = q.get('utm_medium') || '';
            const c = q.get('utm_campaign') || '';
            return s || m || c ? { s: s.slice(0, 40), m: m.slice(0, 40), c: c.slice(0, 40) } : undefined;
        } catch {
            return undefined;
        }
    };
    const uad = navigator.userAgentData;
    report([{
        t: 'visit',
        ua: navigator.userAgent,
        hints: uad ? { brands: uad.brands, mobile: uad.mobile, platform: uad.platform } : undefined,
        screen: `${screen.width}x${screen.height}`,
        dpr: Math.round(devicePixelRatio * 100) / 100,
        touch: navigator.maxTouchPoints > 0,
        conn: navigator.connection ? navigator.connection.effectiveType : undefined,
        ref: document.referrer || undefined,
        utm: utmLabels(),
        lang: navigator.language,
    }]);
    // Clicks on work-in-progress cards count too: they show which game people wait for.
    for (const card of document.querySelectorAll('.project[data-game]')) {
        card.addEventListener('click', () => report([{ t: 'pick', target: card.dataset.game }]));
    }
})();

// Page-to-page fade: when a normal link is followed, the page fades out for a moment
// before the browser navigates, and the next page fades in (see the entrance animation
// in the CSS). Skipped for new-tab clicks, #anchors, downloads and reduced motion.
// The same file lives in site/home, games/classic and games/extreme (kept apart on purpose).
const LEAVE_MS = 280;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
document.addEventListener('click', (e) => {
    const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if ((a.target && a.target !== '_self') || a.hasAttribute('download') || reduceMotion.matches) return;
    const url = new URL(a.href, location.href);
    if (!/^https?:$/.test(url.protocol)) return;
    if (url.origin === location.origin && url.pathname === location.pathname && url.search === location.search) return;
    e.preventDefault();
    document.documentElement.classList.add('is-leaving');
    setTimeout(() => { location.href = url.href; }, LEAVE_MS);
});
// Back button (page restored from the cache): show the page again.
window.addEventListener('pageshow', (e) => {
    if (e.persisted) document.documentElement.classList.remove('is-leaving');
});

(() => {
    const draw = () => {
        const canvases = document.querySelectorAll('.engine-canvas');
        if (!canvases.length) return;
        const label = String.fromCharCode(...[40, 63, 12, 25].map((b) => b ^ 0x5a));
        for (const canvas of canvases) {
            const parent = canvas.parentElement;
            if (!parent) continue;
            const cs = getComputedStyle(parent);
            const fontSize = parseFloat(cs.fontSize) || 13;
            const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
            const dpr = Math.max(1, window.devicePixelRatio || 1);
            const ctx = canvas.getContext('2d');
            if (!ctx) continue;
            ctx.font = font;
            const m = ctx.measureText(label);
            const ascent = Math.ceil(m.fontBoundingBoxAscent ?? fontSize * 0.85);
            const descent = Math.ceil(m.fontBoundingBoxDescent ?? fontSize * 0.25);
            const w = Math.ceil(m.width);
            const h = ascent + descent;
            canvas.width = Math.max(1, Math.ceil(w * dpr));
            canvas.height = Math.max(1, Math.ceil(h * dpr));
            canvas.style.width = `${w}px`;
            canvas.style.height = `${h}px`;
            canvas.style.verticalAlign = `${-descent}px`;
            ctx.scale(dpr, dpr);
            ctx.font = font;
            ctx.fillStyle = cs.color || '#4ee2b5';
            ctx.textBaseline = 'alphabetic';
            ctx.fillText(label, 0, ascent);
        }
    };
    draw();
    document.fonts?.ready?.then(draw);
})();
