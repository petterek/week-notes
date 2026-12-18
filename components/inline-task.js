/**
 * <inline-task task-id="<id>" state="open|done">
 *
 * Renders an interactive checkbox + task text for tasks referenced
 * inline in saved notes. The two reference forms are produced by
 * linkMentions on the server:
 *
 *   {{?<id>}} → <inline-task task-id="<id>" state="open">
 *   {{!<id>}} → <inline-task task-id="<id>" state="done">
 *
 * On click, the component flips the task state via
 * /api/tasks/:id/close-from-note, which also rewrites the marker in
 * the source note file so the new state survives a reload.
 *
 * On a successful toggle, a 'task-closed' CustomEvent is dispatched
 * (bubbles, composed) with detail = { taskId, done }. Global UI like
 * the open-tasks sidebar can listen for it on document/window and
 * refresh.
 *
 * The task text is fetched lazily from /api/tasks (one fetch shared
 * across instances on the page).
 */
import { WNElement, escapeHtml, html, linkEntityMentions, unsafeHTML } from './_shared.js';
import { createMentionSource } from '/components/wn-mention-source.js';

const mentionSource = createMentionSource({
    serviceFor: key => window['week-note-services']?.[`${key}_service`],
});

const STYLES = `
    :host {
        display: inline;
        font: inherit;
    }
    .wrap {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        vertical-align: baseline;
        padding: 0 4px;
        border-radius: 4px;
        background: var(--surface-alt, #f1f3f5);
        border: 1px solid var(--border, #c8ccd0);
        color: var(--text, #1a1a1a);
        line-height: 1.35;
    }
    .wrap.done .text {
        text-decoration: line-through;
        opacity: 0.7;
    }
    .wrap.deleted {
        background: var(--surface-alt, #fde8e8);
        border-color: var(--danger, #c0392b);
        color: var(--danger, #c0392b);
        opacity: 0.85;
    }
    .wrap.deleted .text {
        text-decoration: line-through;
        color: var(--danger, #c0392b);
    }
    input[type="checkbox"] {
        margin: 0;
        cursor: pointer;
    }
    .text {
        font-size: 0.95em;
    }
    .text.busy {
        opacity: 0.5;
    }
    .err {
        color: var(--danger, #c0392b);
        font-size: 0.85em;
        margin-left: 4px;
    }
`;

let _taskCache = null;
let _taskCachePromise = null;

function loadTaskMap() {
    if (_taskCache) return Promise.resolve(_taskCache);
    if (_taskCachePromise) return _taskCachePromise;
    _taskCachePromise = fetch('/api/tasks?all=1').then(r => r.json()).then(arr => {
        const map = {};
        if (Array.isArray(arr)) arr.forEach(t => { if (t && t.id) map[t.id] = t; });
        _taskCache = map;
        _taskCachePromise = null;
        return map;
    }).catch(() => {
        _taskCachePromise = null;
        return {};
    });
    return _taskCachePromise;
}

class InlineTask extends WNElement {
    static get observedAttributes() { return ['task-id', 'state']; }

    css() { return STYLES; }

    connectedCallback() {
        super.connectedCallback();
        if (!this._wired) {
            this._wired = true;
            // Delegate via shadowRoot so re-rendering doesn't re-bind.
            this.shadowRoot.addEventListener('change', (e) => {
                if (e.target && e.target.matches('input[type="checkbox"]')) {
                    this._onToggle(e.target);
                }
            });
        }
    }

    attributeChangedCallback(name, oldVal, newVal) {
        if (name === 'task-id' && oldVal !== newVal) this.invalidateAwait('taskData');
        super.attributeChangedCallback(name, oldVal, newVal);
    }

    loadData() {
        const id = this.getAttribute('task-id') || '';
        return {
            taskData: async () => {
                const task = id ? (await loadTaskMap())[id] : null;
                if (!task?.text?.includes('@')) return { task };
                try {
                    return { task, mentions: await mentionSource.loadAll() };
                } catch (error) {
                    console.warn('Kunne ikke laste omtaler for oppgaven:', error);
                    return { task };
                }
            },
        };
    }

    render({ taskData: { task, mentions } = {}, _loading = false } = {}) {
        const id = this.getAttribute('task-id') || '';
        const attrState = (this.getAttribute('state') || 'open') === 'done' ? 'done' : 'open';
        const isDeleted = !!(task && task.deleted);
        // Use live task.done from the API when available; fall back to the note
        // marker state (attrState) while the data is still loading or not found.
        const liveState = task ? (task.done ? 'done' : 'open') : attrState;
        const state = isDeleted ? 'deleted' : liveState;
        const checked = state === 'done' ? 'checked' : '';
        const text = task ? (task.text || '') : (_loading && id ? '…' : '');
        const titleHtml = mentions
            ? unsafeHTML(linkEntityMentions(escapeHtml(text), mentions.people, mentions.companies, mentions.teams))
            : text;
        const suffix = isDeleted ? ' (slettet)' : '';
        const cb = isDeleted
            ? html`<input type="checkbox" disabled aria-label="Slettet oppgave" />`
            : html`<input type="checkbox" ${checked} aria-label="${state === 'done' ? 'Gjenåpne oppgave' : 'Lukk oppgave'}" />`;
        return html`<span class="wrap ${state}" title="${isDeleted ? 'Denne oppgaven er slettet' : ''}">
            ${cb}
            <span class="text">${titleHtml}${suffix}</span>
            <span class="err" hidden></span>
        </span>`;
    }

    async _onToggle(cb) {
        const id = this.getAttribute('task-id');
        if (!id) return;
        const wantDone = !!cb.checked;
        const errEl = this.shadowRoot.querySelector('.err');
        const textEl = this.shadowRoot.querySelector('.text');
        if (errEl) { errEl.hidden = true; errEl.textContent = ''; }

        // When marking done, ask the user for an optional completion
        // comment via <task-complete-modal> before flipping state.
        // Re-opening (done → open) keeps the direct, no-prompt flow.
        if (wantDone) {
            try {
                const task = (_taskCache && _taskCache[id])
                    || { id, text: textEl ? textEl.textContent : '' };
                const result = await new Promise((resolve) => {
                    this.dispatchEvent(new CustomEvent('task:request-complete', {
                        bubbles: true, composed: true,
                        detail: { id, text: task.text || '', callback: resolve },
                    }));
                });
                if (!result || !result.confirmed) {
                    cb.checked = false;
                    return;
                }
                if (textEl) textEl.classList.add('busy');
                const resp = await fetch(`/api/tasks/${encodeURIComponent(id)}/close-from-note`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ done: true, comment: result.comment || '' }),
                });
                const data = await resp.json();
                if (!resp.ok || !data.ok) throw new Error(data.error || 'Kunne ikke oppdatere');
                if (_taskCache && _taskCache[id]) _taskCache[id].done = true;
                this.setAttribute('state', 'done');
                this.dispatchEvent(new CustomEvent('task-closed', {
                    bubbles: true, composed: true,
                    detail: { taskId: id, done: true, comment: result.comment || '' },
                }));
            } catch (err) {
                cb.checked = false;
                if (errEl) { errEl.hidden = false; errEl.textContent = '⚠ ' + (err.message || 'Feil'); }
            } finally {
                if (textEl) textEl.classList.remove('busy');
            }
            return;
        }

        // Re-open path (done → open): no dialog, direct API call.
        if (textEl) textEl.classList.add('busy');
        try {
            const resp = await fetch(`/api/tasks/${encodeURIComponent(id)}/close-from-note`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ done: false }),
            });
            const data = await resp.json();
            if (!resp.ok || !data.ok) throw new Error(data.error || 'Kunne ikke oppdatere');
            if (_taskCache && _taskCache[id]) _taskCache[id].done = false;
            this.setAttribute('state', 'open');
            this.dispatchEvent(new CustomEvent('task-closed', {
                bubbles: true, composed: true,
                detail: { taskId: id, done: false },
            }));
        } catch (err) {
            cb.checked = true;
            if (errEl) { errEl.hidden = false; errEl.textContent = '⚠ ' + (err.message || 'Feil'); }
        } finally {
            if (textEl) textEl.classList.remove('busy');
        }
    }
}

if (!customElements.get('inline-task')) customElements.define('inline-task', InlineTask);
