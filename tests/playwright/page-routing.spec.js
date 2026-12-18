const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const {
    resolvePageRoute,
} = require('../../lib/page-routes');
const createPageShell = require('../../lib/page-shell');

function makeShell() {
    return createPageShell({
        escapeHtml(value) {
            return String(value)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
        },
        navbarHtml() {
            return '<nav id="appNav"><nav-button href="/" data-key="h"></nav-button><nav-button href="/tasks" data-key="o"></nav-button></nav>';
        },
        getActiveTheme() {
            return 'light';
        },
        getMePersonKey() {
            return 'me';
        },
        getDataContext() {
            return 'playwright';
        },
    });
}

test('page route manifest resolves shell titles and fragment URLs', () => {
    const home = resolvePageRoute('/index.html?tab=notes#anchor');
    expect(home).toMatchObject({
        path: '/',
        fragment: '/pages/home.html',
        shellTitle: 'Ukenotater',
        fragmentTitle: 'Hjem',
    });

    const calendar = resolvePageRoute('/calendar/2026-W01?view=all#top');
    expect(calendar).toMatchObject({
        path: '/calendar/2026-W01',
        fragment: '/pages/calendar.html',
        shellTitle: 'Kalender',
        fragmentTitle: 'Kalender',
    });

    const allContexts = resolvePageRoute('/calendar/all/2026-W01');
    expect(allContexts).toMatchObject({
        path: '/calendar/all/2026-W01',
        fragment: '/pages/calendar-all.html',
        shellTitle: 'Alle kontekster — Kalender',
        fragmentTitle: 'Alle kontekster — Kalender',
    });
});

test('page shell keeps the route manifest and script order intact', () => {
    const render = makeShell();
    const html = render('Kalender', '<section id="body">body</section>');

    expect(html).toContain('window.WN_PAGE_ROUTES=');
    expect(html).toContain('window.WN_ME_PERSON_KEY=');
    expect(html.indexOf('/app-shell.js')).toBeLessThan(html.indexOf('/components/_shared.js'));
    expect(html.indexOf('/components/_shared.js')).toBeLessThan(html.indexOf('/service-registry.js'));
    expect(html.indexOf('marked.min.js')).toBeLessThan(html.indexOf('/emoji-ext.js'));
});

test('app shell parses as a classic browser script', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'public/app-shell.js'), 'utf8');
    expect(() => new Function(src)).not.toThrow();
    expect(src.includes("addEventListener('mouseover'")).toBe(true);
    expect(src.includes("addEventListener('select-person'")).toBe(true);
});

test('service registry keeps the browser aliases', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'public/service-registry.js'), 'utf8');
    expect(src).toContain("window['week-note-services']");
    expect(src).toContain('window.WeekNoteServices');
    expect(src).toContain('week-note-services:ready');
    const body = src.replace(/^import .*$/mg, '').replace(/^export /mg, '');
    expect(() => new Function(body)).not.toThrow();
});

test('the shared manifest includes new-note navigation and preserves fragment titles', () => {
    expect(resolvePageRoute('/editor?date=2099-01-01#draft')).toMatchObject({
        fragment: '/pages/editor.html', shellTitle: 'Nytt notat',
    });
    expect(resolvePageRoute('/notes').fragmentTitle).toBe('Notater · Ukenotater');
    expect(resolvePageRoute('/editor/2099-W01/existing.md').serverShell).toBe(false);
});

test('the running server serves external shell modules and injects request bootstrap data', async ({ request }) => {
    const shell = await request.get('/tasks');
    expect(shell.ok()).toBeTruthy();
    const html = await shell.text();
    expect(html).toContain('window.WN_PAGE_ROUTES=');
    expect(html).toContain('src="/app-shell.js"');
    expect(html).toContain('src="/service-registry.js"');
    for (const file of ['/app-shell.js', '/service-registry.js']) {
        const response = await request.get(file);
        expect(response.ok(), file).toBeTruthy();
        expect(response.headers()['content-type']).toContain('application/javascript');
    }
});

test('SPA navigation preserves query strings and anchors without replacing the shell', async ({ page }) => {
    await page.goto('/tasks', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('tasks-page')).toBeVisible();
    const navigated = await page.evaluate(() => {
        window.shellNavigationMarker = 'same document';
        return window.spaNavigate('/editor?date=2099-01-01#draft');
    });
    expect(navigated).toBe(true);
    await expect(page).toHaveURL(/\/editor\?date=2099-01-01#draft$/);
    await expect(page.locator('note-editor')).toBeVisible();
    expect(await page.evaluate(() => window.shellNavigationMarker)).toBe('same document');
    await page.goBack();
    await expect(page.locator('tasks-page')).toBeVisible();
    expect(await page.evaluate(() => window.shellNavigationMarker)).toBe('same document');
    await page.goForward();
    await expect(page).toHaveURL(/\/editor\?date=2099-01-01#draft$/);
    await expect(page.locator('note-editor')).toBeVisible();
});

test('initial fragment failure offers a retry without losing the URL', async ({ page }) => {
    await page.route('**/pages/tasks.html', route => route.fulfill({ status: 503 }), { times: 1 });
    await page.goto('/tasks?view=all');
    const content = page.locator('#content');
    await expect(content.getByRole('alert')).toContainText('Kunne ikke laste siden');
    await content.getByRole('button', { name: 'Prøv igjen' }).press('Enter');
    await expect(content.locator('tasks-page')).toBeVisible();
    await expect(page).toHaveURL(/\/tasks\?view=all$/);
});

for (const [path, key, prefix, selector] of [
    ['/meeting-series', 'series', 'ms', 'meeting-series-page .mp-item.selected'],
    ['/goals', 'goal', 'g', 'goals-page .gp-item.selected'],
]) {
    test(`same-page ${path} links update the selection on click and Back`, async ({ page, request }) => {
        const entries = [];
        try {
            for (const title of ['Original item', 'Linked item']) {
                const response = await request.post(`/api${path}`, { data: { title } });
                expect(response.ok()).toBeTruthy();
                entries.push((await response.json())[key]);
            }
            const [first, second] = entries;
            await page.goto(`${path}#${prefix}-${first.id}`);
            const selected = page.locator(selector);
            await expect(selected).toContainText(first.title);
            await clickFragmentLink(page, `#${prefix}-${second.id}`);
            await expect(selected).toContainText(second.title);
            await page.goBack();
            await expect(selected).toContainText(first.title);
        } finally {
            for (const entry of entries) await request.delete(`/api${path}/${entry.id}`);
        }
    });
}

test('a same-page result link highlights its result', async ({ page, request }) => {
    const response = await request.post('/api/results', { data: { text: 'Linked result' } });
    expect(response.ok()).toBeTruthy();
    const { result: { id } } = await response.json();
    try {
        await page.goto('/results');
        const result = page.locator(`results-page [id="rp-card-${id}"]`);
        await expect(result).toBeVisible();
        await clickFragmentLink(page, `#r-${id}`);
        await expect(result).toHaveClass(/\bflash\b/);
    } finally {
        await request.delete(`/api/results/${id}`);
    }
});

async function clickFragmentLink(page, hash) {
    await page.evaluate(href => {
        const link = document.createElement('a');
        link.href = href;
        link.textContent = 'Go to linked item';
        document.body.prepend(link);
    }, hash);
    await page.getByRole('link', { name: 'Go to linked item' }).click();
}

test('a newer SPA navigation wins when an older fragment is still loading', async ({ page }) => {
    await page.goto('/tasks');
    await expect(page.locator('tasks-page')).toBeVisible();
    let release;
    const blocked = new Promise(resolve => { release = resolve; });
    let handled;
    const finished = new Promise(resolve => { handled = resolve; });
    await page.route('**/pages/calendar.html', async route => {
        await blocked;
        try {
            await route.fulfill({ body: '<title>Stale calendar</title><p>Stale calendar</p>' });
        } finally {
            handled();
        }
    });
    const requested = page.waitForRequest('**/pages/calendar.html');
    try {
        await page.evaluate(() => { window.spaNavigate('/calendar'); });
        await requested;
        await page.evaluate(() => { window.spaNavigate('/notes'); });
        await expect(page.locator('notes-page')).toBeVisible();
    } finally {
        release();
    }
    await finished;
    await expect(page).toHaveURL(/\/notes$/);
    await expect(page.locator('notes-page')).toBeVisible();
});

test('calendar navigation crosses an ISO week-year and keeps its links in the shell', async ({ page }) => {
    await page.goto('/calendar/2021-W01');
    const calendar = page.locator('week-notes-calendar');
    await expect(calendar.getByText(/2021-W01/)).toBeVisible();
    await calendar.locator('[data-nav="prev"]').click();
    await expect(calendar.getByText(/2020-W53/)).toBeVisible();
    await expect(calendar.locator('week-calendar')).toHaveAttribute('start-date', '2020-12-28');
    await expect(calendar.locator('week-calendar')).toHaveAttribute('end-date', '2021-01-03');
    await page.evaluate(() => { window.shellNavigationMarker = 'same document'; });
    await calendar.getByTitle('Vis alle kontekster').click();
    await expect(page).toHaveURL(/\/calendar\/all$/);
    await expect(page.locator('all-contexts-calendar')).toBeVisible();
    expect(await page.evaluate(() => window.shellNavigationMarker)).toBe('same document');
});

test('search help opens from the keyboard and remembers its state', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Søk', exact: true }).click();
    const search = page.locator('global-search');
    const help = search.getByText('❓ Hjelp', { exact: true });
    const example = search.getByText('Flere ord', { exact: true });
    await expect(example).toBeHidden();
    await help.focus();
    await page.keyboard.press('Space');
    await expect(example).toBeVisible();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('gs.help'))).toBe('1');
    await page.reload();
    await page.getByRole('button', { name: 'Søk', exact: true }).click();
    await expect(example).toBeVisible();
    await search.getByRole('button', { name: 'Alle', exact: true }).click();
});

test('extracted shell still routes entity callout selections', async ({ page }) => {
    await page.goto('/tasks', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('tasks-page')).toBeVisible();
    await page.evaluate(() => {
        window.shellNavigationMarker = 'same document';
        document.getElementById('appEntityCallout').dispatchEvent(new CustomEvent('select-person', {
            detail: { key: 'ada' }, bubbles: true, composed: true,
        }));
    });
    await expect(page).toHaveURL(/\/tasks$/);
    await expect(page.locator('#personViewModal[open] people-page[person-key="ada"]')).toBeVisible();
    expect(await page.evaluate(() => window.shellNavigationMarker)).toBe('same document');
});

test('/editor shows only the rich editor help line, not a duplicate shortcuts block', async ({ page }) => {
    await page.goto('/editor');
    const editor = page.locator('note-editor');
    const help = editor.locator('feature-rich-text-area .editor-help');
    for (const label of ['@ omtale', '[[? resultat', '# tag', '{{m:? møte']) {
        await expect(help).toContainText(label);
    }
    await expect(editor.locator('.ne-shortcuts')).toHaveCount(0);
});

test('/editor rich editor owns [[? result lookup; # tag stays a note-editor trigger', async ({ page, request }) => {
    const text = `Resultat ${Date.now()}`;
    const result = await (await request.post('/api/results', { data: { text } })).json();
    const id = result.id || result.result?.id;
    expect(id).toBeTruthy();
    try {
        await page.goto('/editor');
        const field = page.locator('note-editor feature-rich-text-area');
        const textarea = field.locator('textarea');
        await textarea.fill('');
        await textarea.pressSequentially('[[?' + text.split(' ')[1]);
        await expect(field.locator('[role="listbox"]')).toContainText(text);
        await textarea.press('Enter');
        await expect(textarea).toHaveValue(`[[?${id}]] `);

        await textarea.pressSequentially('#nytag');
        await expect(field.locator('[role="listbox"]')).toContainText('nytag');
        await textarea.press('Enter');
        await expect(textarea).toHaveValue(`[[?${id}]] nytag `);
        await expect.poll(() => page.locator('note-editor').evaluate(el =>
            el.shadowRoot.querySelector('.ne-tags').tags)).toContain('nytag');
    } finally {
        await request.delete(`/api/results/${id}`);
    }
});
