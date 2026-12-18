/**
 * Shared module for week-notes web components.
 *
 * Provides:
 *   - html``  — lit-html-style tagged template (escapes interpolations,
 *               inlines nested html`` results unescaped, accepts arrays).
 *   - unsafeHTML(s) — wraps a raw HTML string for safe interpolation.
 *   - escapeHtml(s)
 *   - linkMentions(htmlStr, people, companies) — server mirror.
 *   - wireMentionClicks(host) — bubbles 'mention-clicked' on click.
 *   - isoWeek(date)
 *   - WNElement — base class for shadow-DOM components. Subclasses
 *       implement css() and render(); base handles attachShadow,
 *       adoptedStyleSheets, render-on-connect, and re-render on
 *       observed attribute changes. Manual: this.requestRender().
 *
 * Loaded as an ES module (`<script type="module">`). All exports are
 * named ESM exports — nothing is attached to `window`.
 */

export function escapeHtml(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Mirror server-side linkMentions: convert note markers and @key tokens
 * in already-escaped HTML. Wrap the result with unsafeHTML() in html``.
 */
export function linkMentions(s, people, companies, teams) {
    if (!s) return s;
    let out = s.replace(/\{\{m:([!?])([^{}\s]+)\}\}/g, (_m, kind, id) => {
        const cls = kind === '!' ? 'inline-meeting done' : 'inline-meeting';
        return `<a class="${cls}" href="/calendar#m-${escapeHtml(id)}" title="Vis i kalender">🤝 Møte</a>`;
    });
    out = out.replace(/\{\{m:([^{}]+)\}\}/g, (_m, inner) => {
        return `<span class="inline-action meeting">🤝 ${escapeHtml(inner.trim())}</span>`;
    });
    out = out.replace(/\{\{([^{}]+)\}\}/g, (_m, inner) => {
        const t = inner.trim();
        if (!t) return '';
        return `<inline-action kind="task" label="${escapeHtml(t)}"></inline-action>`;
    });
    out = out.replace(/\[\[\?([^\[\]\s]+)\]\]/g, (_m, id) => {
        return `<inline-result result-id="${escapeHtml(id)}"></inline-result>`;
    });
    out = out.replace(/\[\[([^\[\]]+)\]\]/g, (_m, inner) => {
        const t = inner.trim();
        if (!t) return '';
        return `<inline-action kind="result" label="${escapeHtml(t)}"></inline-action>`;
    });
    return linkEntityMentions(out, people, companies, teams);
}

export function linkEntityMentions(s, people = [], companies = [], teams = []) {
    // Expand @mentions only in text content (not inside HTML tags/attributes).
    const mentionRe = /(^|[\s\n(\[>])@([a-zA-ZæøåÆØÅ][a-zA-ZæøåÆØÅ0-9_-]*)/g;
    const parts = s.split(/(<[^>]*>)/);
    for (let i = 0; i < parts.length; i++) {
        if (i % 2 === 1) continue; // skip HTML tags
        parts[i] = parts[i].replace(mentionRe, (_m, pre, name) => {
            let lc = name.toLowerCase();
            let display = name;
            if (lc === 'me') {
                const mapped = (typeof window !== 'undefined' && window.mePersonKey) || '';
                if (!mapped) {
                    return `${pre}<entity-mention kind="person" key="" label="@me"></entity-mention>`;
                }
                lc = mapped;
                display = mapped;
            }
            const c = companies.find(x => x.key === lc);
            if (c) {
                return `${pre}<entity-mention kind="company" key="${escapeHtml(c.key)}" label="${escapeHtml(c.name || display)}"></entity-mention>`;
            }
            const team = teams?.find(x => x.key === lc);
            if (team) {
                return `${pre}<entity-mention kind="team" key="${escapeHtml(team.key)}" label="${escapeHtml(team.name || display)}"></entity-mention>`;
            }
            const p = people.find(x => x.name === display || x.key === lc);
            const finalDisplay = p ? (p.firstName ? (p.lastName ? `${p.firstName} ${p.lastName}` : p.firstName) : p.name) : display;
            const key = p ? (p.key || (p.name || '').toLowerCase()) : lc;
            return `${pre}<entity-mention kind="person" key="${escapeHtml(key)}" label="${escapeHtml(finalDisplay)}"></entity-mention>`;
        });
    }
    return parts.join('');
}

export function wireMentionClicks(host) {
    host.addEventListener('click', (ev) => {
        const a = ev.target.closest('a.mention-link');
        if (!a || !host.contains(a)) return;
        ev.preventDefault();
        const id = a.dataset.companyKey || a.dataset.personKey || '';
        host.dispatchEvent(new CustomEvent('mention-clicked', {
            bubbles: true, cancelable: true, detail: { id },
        }));
    });
}

export function isoWeek(d) {
    return isoWeekForDate(Temporal.PlainDate.from(d.toISOString().split('T')[0]));
}

export function isoWeekForDate(date) {
    return `${date.yearOfWeek}-W${String(date.weekOfYear).padStart(2, '0')}`;
}

export function isoWeekMonday(week) {
    const match = /^(\d{4})-W(\d{2})$/.exec(week);
    if (!match) return null;
    const jan4 = new Temporal.PlainDate(Number(match[1]), 1, 4);
    return jan4.subtract({ days: jan4.dayOfWeek - 1 }).add({ weeks: Number(match[2]) - 1 });
}

export function shiftIsoWeek(week, delta) {
    const monday = isoWeekMonday(week);
    return monday ? isoWeekForDate(monday.add({ weeks: delta })) : week;
}

export function readHashId(prefix) {
    const hash = location.hash;
    if (!hash.startsWith(prefix) || hash.length === prefix.length) return null;
    try {
        return decodeURIComponent(hash.slice(prefix.length));
    } catch (error) {
        console.warn('Invalid page fragment identifier', error);
        return null;
    }
}

// --- html tagged template ----------------------------------------------------
const RAW = Symbol('rawHtml');
function rawResult(s) {
    const value = String(s == null ? '' : s);
    return { [RAW]: true, value, toString() { return value; } };
}
export function unsafeHTML(s) { return rawResult(s); }
export function html(strings, ...values) {
    let out = '';
    for (let i = 0; i < strings.length; i++) {
        out += strings[i];
        if (i < values.length) {
            const v = values[i];
            if (v == null || v === false) {
                /* skip */
            } else if (Array.isArray(v)) {
                for (const item of v) {
                    if (item == null || item === false) continue;
                    if (item && typeof item === 'object' && item[RAW]) out += item.value;
                    else out += escapeHtml(String(item));
                }
            } else if (typeof v === 'object' && v[RAW]) {
                out += v.value;
            } else {
                out += escapeHtml(String(v));
            }
        }
    }
    return rawResult(out);
}

// --- WNElement base class ---------------------------------------------------
/**
 * Base class for shadow-DOM components.
 *
 * Lifecycle:
 *   1. constructor → attachShadow({mode:'open'}).
 *   2. connectedCallback → installs CSSStyleSheet from css(), then
 *      requestRender() to call render() and write to shadowRoot.innerHTML.
 *   3. attributeChangedCallback → if connected, requestRender().
 *   4. Subclasses fetch async data and call this.requestRender() when done.
 *
 * Subclasses define:
 *   static get observedAttributes() { return ['week', 'service', ...]; }
 *   css() { return STYLES; }                    // returns a CSS string
 *   render() { return html`...`; }              // returns html`` result
 *
 * Helpers on the base:
 *   this.service        → resolved from getAttribute('<domain>_service')
 *                         where <domain> = static get domain (subclass).
 *                         The attribute value is a dot-separated path from
 *                         `window`, e.g. "week-note-services.tasks_service".
 *   this.serviceFor(k)  → resolved from getAttribute('<k>_service')
 *   this.renderNoService() → html`` placeholder for the service-missing case
 */
export class WNElement extends HTMLElement {
    static get domain() { return null; }

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
    }

    connectedCallback() {
        this._applyCss();
        this.requestRender();
    }

    attributeChangedCallback() {
        if (this.isConnected) {
            this._applyCss();
            this.requestRender();
        }
    }

    _applyCss() {
        const css = this.css();
        if (!css) return;
        if (!this._sheet) {
            this._sheet = new CSSStyleSheet();
            this.shadowRoot.adoptedStyleSheets = [this._sheet];
        }
        if (this._lastCss !== css) {
            this._sheet.replaceSync(css);
            this._lastCss = css;
        }
    }

    requestRender() {
        const token = (this._renderToken = (this._renderToken || 0) + 1);
        const deps = this.loadData();
        const hasDeps = deps && typeof deps === 'object' && Object.keys(deps).length > 0;
        if (hasDeps) {
            const allCached = this._allCached(Object.keys(deps));
            if (!allCached) {
                this._applyMaybe(this.render({ _loading: true }), token, { _loading: true });
            }
            this.awaitAll(deps).then(data => {
                if (token !== this._renderToken) return;
                const ctx = { ...data, _loading: false };
                this._applyMaybe(this.render(ctx), token, ctx);
            }).catch(() => {});
            return;
        }
        this._applyMaybe(this.render({}), token, {});
    }

    _allCached(keys) {
        if (!this._awaitCache) return false;
        for (const k of keys) {
            if (!(k in this._awaitCache)) return false;
        }
        return true;
    }

    _applyMaybe(r, token, ctx) {
        if (r && typeof r.then === 'function') {
            r.then(v => { if (token === this._renderToken) this._applyRender(v, ctx); })
             .catch(() => {});
            return;
        }
        this._applyRender(r, ctx);
    }

    _applyRender(r, ctx) {
        if (r == null || r === false) { this.shadowRoot.innerHTML = ''; }
        else this.shadowRoot.innerHTML = (typeof r === 'object' && r.value != null) ? r.value : String(r);
        // Post-render hook: subclasses override afterRender(data) to wire
        // events or push data into freshly rendered child elements.
        // Guaranteed to run synchronously after shadowRoot.innerHTML is
        // written, so query selectors find the new nodes.
        try { this.afterRender(ctx || {}); } catch (_) {}
    }

    /**
     * Lifecycle hook called immediately after the base writes
     * shadowRoot.innerHTML for a render. Receives the same `data`
     * argument that was passed to render(). Default is a no-op.
     * Subclasses override to wire event listeners, populate child
     * components with imperative APIs (setData, .meta = …), etc.
     */
    afterRender(_data) {}

    /**
     * Subclasses override to declare async data dependencies for
     * render(). Return a map of `{ key: () => Promise }`. The base
     * class awaits them in parallel (memoized via awaitAll) and
     * passes the resolved map as the first argument to render().
     *
     *     loadData() {
     *         return {
     *             types: () => this._fetchTypes(),
     *             people: () => this._fetchPeople(),
     *         };
     *     }
     *     render({ types, people }) { return html`…`; }
     *
     * Call `this.invalidateAwait('types')` (or no arg to clear all)
     * before `requestRender()` when an underlying input changes.
     * Default returns null — no async deps, render() is called
     * synchronously with `{}`.
     */
    loadData() { return null; }

    /**
     * Memoized parallel async loader. Called by requestRender() with
     * the result of loadData(), but can also be used ad-hoc inside
     * render() or elsewhere. Each key's factory is invoked at most
     * once per element instance.
     */
    async awaitAll(map) {
        const cache = this._awaitCache || (this._awaitCache = {});
        const keys = Object.keys(map || {});
        await Promise.all(keys.map(k => {
            if (!(k in cache)) {
                try {
                    const v = typeof map[k] === 'function' ? map[k]() : map[k];
                    cache[k] = Promise.resolve(v);
                } catch (e) { cache[k] = Promise.reject(e); }
            }
            return cache[k].catch(() => undefined);
        }));
        const out = {};
        for (const k of keys) {
            try { out[k] = await cache[k]; } catch (_) { out[k] = undefined; }
        }
        return out;
    }

    invalidateAwait(key) {
        if (!this._awaitCache) return;
        if (key == null) this._awaitCache = {};
        else delete this._awaitCache[key];
    }

    css() { return ''; }
    render() { return ''; }

    // Resolve a dot-separated path from `window`. Each segment is read with
    // bracket access so segments may contain dashes etc.
    // e.g. "week-note-services.tasks_service"
    //   → window['week-note-services']['tasks_service']
    _resolvePath(path) {
        if (!path || typeof window === 'undefined') return null;
        const parts = String(path).split('.');
        let cur = window;
        for (const p of parts) {
            if (cur == null) return null;
            cur = cur[p];
        }
        return cur || null;
    }

    // Look up a service via the `<key>_service` attribute. Resolves the
    // attribute value as a dot-separated path from `window`.
    serviceFor(key) {
        if (!key) return null;
        return this._resolvePath(this.getAttribute(key + '_service'));
    }
    // Primary service for this component's domain (subclass `static get domain`).
    get service() {
        return this.serviceFor(this.constructor.domain);
    }
    renderNoService() {
        return html`<p style="color:var(--danger);font-style:italic;margin:0">no service connected</p>`;
    }
}

// --- Modal z-index stacking ---
// Each modal calls modalZ.next() on open and modalZ.release() on close.
// Guarantees that later-opened modals always sit on top.
const _modalZ = { base: 9000, step: 10, current: 9000 };
export const modalZ = {
    next()    { _modalZ.current += _modalZ.step; return _modalZ.current; },
    release() { _modalZ.current = Math.max(_modalZ.base, _modalZ.current - _modalZ.step); },
    get current() { return _modalZ.current; },
};
