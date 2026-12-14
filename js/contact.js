// Contact form. It appears only when the contact service says it is ready; otherwise the
// section shows just the email addresses. Cloudflare Turnstile (the bot check) is loaded
// only when the visitor scrolls near the section.
(() => {
    const form = document.getElementById('contact-form');
    if (!form) return;
    const button = form.querySelector('button[type="submit"]');
    const bugFields = form.querySelector('.bug-fields');
    let token = '';
    let widget = null;
    let startedAt = 0;

    // The addresses stand in for the form: shown while there is no form, and again when it fails.
    const mails = document.querySelector('#contact .contact-mails');
    const show = (state) => {
        if (['captcha', 'limit', 'failed'].includes(state)) mails.hidden = false;
        else if (state === 'sent') mails.hidden = true;
        for (const el of form.querySelectorAll('[data-state]')) el.hidden = el.dataset.state !== state;
    };
    const start = () => { startedAt ||= performance.now(); };
    // A game page's contact button opens ./?topic=bug&game=classic#contact.
    const asked = new URLSearchParams(location.search);
    for (const name of ['topic', 'game']) {
        const select = form.elements[name];
        const value = asked.get(name);
        if ([...select.options].some((o) => o.value && o.value === value)) select.value = value;
    }
    bugFields.hidden = form.elements.topic.value !== 'bug';
    form.addEventListener('focusin', start);
    form.addEventListener('pointerdown', start);
    form.elements.topic.addEventListener('change', () => { bugFields.hidden = form.elements.topic.value !== 'bug'; });

    async function load() {
        let siteKey;
        try {
            const res = await fetch('/api/contact/config', { cache: 'no-store' });
            if (!res.ok) return;
            ({ siteKey } = await res.json());
        } catch { return; }
        if (!siteKey) return;
        form.hidden = false;
        mails.hidden = true;
        window.bvcTurnstileReady = () => {
            widget = window.turnstile.render(form.querySelector('.captcha'), {
                sitekey: siteKey,
                theme: 'dark',
                size: 'flexible',
                // Hidden unless Cloudflare needs the visitor to do something (then it shows by itself).
                appearance: 'interaction-only',
                // A new token must not wipe the "sent" or "failed" note: only the captcha note goes.
                callback: (value) => { token = value; form.querySelector('[data-state="captcha"]').hidden = true; },
                'expired-callback': () => { token = ''; },
                'error-callback': () => { token = ''; show('captcha'); },
            });
        };
        const script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=bvcTurnstileReady';
        script.async = true;
        script.onerror = () => show('captcha');
        document.head.append(script);
    }

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!token) return show('captcha');
        button.disabled = true;
        show('sending');
        const data = Object.fromEntries(new FormData(form));
        let state = 'failed';
        try {
            const res = await fetch('/api/contact', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    topic: data.topic,
                    name: data.name,
                    email: data.email,
                    message: data.message,
                    game: data.game,
                    device: data.device,
                    website: data.website,
                    elapsedMs: startedAt ? Math.round(performance.now() - startedAt) : 0,
                    token,
                }),
            });
            if (res.ok) state = 'sent';
            else if (res.status === 400) state = 'invalid';
            else if (res.status === 403) state = 'captcha';
            else if (res.status === 429) state = 'limit';
        } catch { /* offline: "failed" keeps the text and shows the address */ }
        show(state);
        if (state === 'sent') {
            form.reset();
            bugFields.hidden = true;
            startedAt = 0;
        }
        token = '';
        if (widget !== null) window.turnstile.reset(widget);
        button.disabled = false;
    });

    const observer = new IntersectionObserver((entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        load();
    }, { rootMargin: '600px' });
    observer.observe(document.getElementById('contact'));
})();
