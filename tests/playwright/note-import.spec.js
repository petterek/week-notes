const { test, expect } = require('@playwright/test');

const week = '2099-W24';
const markdown = '# Planlegging\r\n\r\n- Første punkt\r\n- **Neste punkt**\r\n';

test('uploads Markdown files into the chosen week without replacing an earlier note', async ({ page, request }) => {
    const files = ['planlegging.md', 'planlegging-2.md', 'oppsummering.md'];
    try {
        await page.goto('/notes');
        await page.getByLabel('Uke for import').fill(week);
        const picker = page.getByLabel('Markdown-filer');
        const upload = (name, content) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(content) });
        const button = page.getByRole('button', { name: 'Importer notater' });
        await picker.setInputFiles(upload('notat.txt', markdown));
        await button.click();
        await expect(page.getByRole('status')).toContainText('har ikke filendelsen .md');
        await picker.setInputFiles(upload('Planlegging.MD', markdown));
        await button.click();
        await expect(page.getByRole('status')).toHaveText(`1 notat importert til ${week}.`);

        await picker.setInputFiles([
            upload('Planlegging.md', '# A different note\n'),
            upload('Oppsummering.md', 'En [lenke](https://example.com).\n'),
        ]);
        await button.click();
        await expect(page.getByRole('status')).toHaveText(`2 notater importert til ${week}.`);
        await expect(page.getByTitle('Rediger oppsummering', { exact: true })).toBeVisible();
        const index = await (await request.get('/api/notes')).json();
        expect(index.filter(note => note.week === week).map(note => note.file).sort()).toEqual([...files].sort());
        const raw = await request.get(`/api/notes/${week}/planlegging.md/raw`);
        expect(await raw.text()).toBe(markdown);
        await page.getByTitle('Rediger planlegging', { exact: true }).click();
        await expect(page).toHaveURL(`/editor/${week}/planlegging.md`);
    } finally {
        for (const file of files) await request.delete(`/api/notes/${week}/${file}`);
    }
});

test('rejects invalid batches before creating any notes', async ({ request }) => {
    const folder = '2099-W25';
    const valid = { name: 'valid.md', content: '# A note\n' };
    for (const invalid of [
        null,
        { name: 'plain.txt', content: 'Not Markdown' },
        { name: '../elsewhere.md', content: 'Not a filename' },
        { name: 'html.md', content: '<div>Raw HTML</div>' },
        { name: 'link.md', content: '[file](file:///report.md)' },
    ]) {
        const response = await request.post('/api/notes/import', { data: { week: folder, files: [valid, invalid] } });
        expect(response.status(), invalid?.name || 'missing file').toBe(400);
        expect((await response.json()).error).toBeTruthy();
        expect((await request.get(`/api/notes/${folder}/valid.md/raw`)).status()).toBe(404);
    }
    expect((await request.post('/api/notes/import', { data: { week: '2098-W53', files: [valid] } })).status()).toBe(400);
    expect((await request.post('/api/notes/import', {
        headers: { 'Content-Type': 'text/plain' },
        data: JSON.stringify({ week: folder, files: [valid] }),
    })).status()).toBe(415);
    expect((await request.post('/api/notes/import', {
        data: { week: folder, files: [{ ...valid, content: 'a'.repeat(2 * 1024 * 1024) }] },
    })).status()).toBe(413);
});
