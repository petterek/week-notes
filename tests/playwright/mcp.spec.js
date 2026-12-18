const { test, expect } = require('@playwright/test');
const { Client, StreamableHTTPClientTransport, PROTOCOL_VERSION_META_KEY,
    CLIENT_INFO_META_KEY, CLIENT_CAPABILITIES_META_KEY } = require('@modelcontextprotocol/client');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createMcpRoute } = require('../../routes/mcp');
const { generateToken } = require('../../lib/mcp-tokens');
const { createMcpApprovals } = require('../../lib/mcp-approvals');
const { prepareWrite } = require('../../lib/mcp-write-plans');
const { readJsonBody } = require('../../lib/http');

test('Settings creates, copies, edits and revokes tokens with independent tool permissions', async ({ page, context, request, baseURL }) => {
    const tokenPath = '/api/contexts/playwright/mcp-tokens';
    expect((await request.post(tokenPath)).status()).toBe(403);
    expect((await request.post(tokenPath, {
        headers: { Origin: 'https://example.test', 'Sec-Fetch-Site': 'cross-site' },
    })).status()).toBe(403);
    expect((await request.post('/mcp', { data: {} })).status()).toBe(401);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/settings');
    await page.getByRole('button', { name: 'MCP', exact: true }).click();
    const input = page.getByLabel('Nytt MCP-token');
    const generate = async (name, permission) => {
        await page.getByLabel('Tokennavn').fill(name);
        await page.getByRole('checkbox', { name: permission }).check();
        await page.getByRole('button', { name: 'Generer token' }).click();
        await expect(input).toHaveValue(/^wnmcp\.playwright\.[0-9a-f-]{36}\.[\w-]{43}$/);
        return input.inputValue();
    };
    const inspect = async (token, permitted, denied) => {
        const client = new Client({ name: 'settings-test', version: '1' });
        try {
            await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', baseURL), {
                requestInit: { headers: { Authorization: `Bearer ${token}` } },
            }));
            expect((await client.listTools()).tools.map(tool => tool.name)).toEqual([permitted]);
            await expect(client.callTool({ name: denied, arguments: {} })).rejects.toThrow(`Tool ${denied} not found`);
        } finally {
            await client.close();
        }
    };
    try {
        const search = await generate('Search client', 'Søk etter notater');
        await page.getByRole('button', { name: 'Kopier token' }).click();
        await expect(page.getByText('Tokenet er kopiert.')).toBeVisible();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(search);
        const read = await generate('Read client', 'Les notater');
        await inspect(search, 'search_notes', 'read_note');
        await inspect(read, 'read_note', 'search_notes');
        const listed = await (await request.get(tokenPath)).json();
        expect(listed.tokens).toEqual([
            { id: expect.any(String), name: 'Search client', tools: ['search_notes'] },
            { id: expect.any(String), name: 'Read client', tools: ['read_note'] },
        ]);
        await page.reload();
        await expect(page.getByLabel('Aktive MCP-tokener').getByRole('listitem')).toHaveCount(2);
        await expect(input).toBeHidden();
        await page.getByRole('button', { name: 'Rediger: Search client' }).click();
        await page.getByRole('checkbox', { name: 'Søk etter notater' }).uncheck();
        await page.getByRole('checkbox', { name: 'Les notater' }).check();
        await page.getByRole('button', { name: 'Lagre tillatelser' }).click();
        await expect(page.getByText('Tillatelsene er lagret.')).toBeVisible();
        await inspect(search, 'read_note', 'search_notes');
        const statusWithToken = async value => (await request.get('/mcp', {
            headers: { Authorization: `Bearer ${value}` },
        })).status();
        page.once('dialog', dialog => dialog.accept());
        await page.getByRole('button', { name: 'Tilbakekall: Search client' }).click();
        await expect(page.getByText('Tokenet er tilbakekalt.')).toBeVisible();
        expect(await statusWithToken(search)).toBe(401);
        expect(await statusWithToken(read)).toBe(405);
    } finally {
        await page.evaluate(async path => {
            const { tokens } = await (await fetch(path)).json();
            await Promise.all(tokens.map(({ id }) => fetch(`${path}/${id}`, { method: 'DELETE' })));
            await navigator.clipboard.writeText('');
        }, tokenPath);
    }
});

test('Settings shows when MCP token management is unavailable', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/mcp-tokens', route => route.fulfill({
        status: 403, json: { error: 'MCP requires a loopback connection' },
    }));
    await page.goto('/settings');
    await page.getByRole('button', { name: 'MCP', exact: true }).click();
    await expect(page.getByText(/MCP requires a loopback connection/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Generer token' })).toBeDisabled();
    expect(errors).toEqual([]);
});

test('Settings can change a collection permission without granting note access', async ({ page, baseURL }) => {
    await page.goto('/settings');
    await page.getByRole('button', { name: 'MCP', exact: true }).click();
    const tokenPath = '/api/contexts/playwright/mcp-tokens';
    try {
        expect(await page.locator('[data-mcp-form] input[name="tool"]').evaluateAll(
            elements => elements.map(element => element.value).sort(),
        )).toEqual(['read_companies', 'read_goals', 'read_meeting_series', 'read_meetings', 'read_note',
            'read_people', 'read_places', 'read_results', 'read_tasks', 'read_teams', 'search_notes', 'write_goals',
            'write_meetings', 'write_notes', 'write_people', 'write_tasks']);
        await page.getByLabel('Tokennavn').fill('Tasks client');
        await page.getByRole('checkbox', { name: 'Les oppgaver' }).check();
        await page.getByRole('button', { name: 'Generer token' }).click();
        await expect(page.getByLabel('Nytt MCP-token')).toHaveValue(/^wnmcp\./);
        const token = await page.getByLabel('Nytt MCP-token').inputValue();
        expect(token).toMatch(/^wnmcp\./);
        const client = new Client({ name: 'tasks-test', version: '1' });
        try {
            await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', baseURL), {
                requestInit: { headers: { Authorization: `Bearer ${token}` } },
            }));
            expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['read_tasks']);
            await page.getByRole('button', { name: 'Rediger: Tasks client' }).click();
            await page.getByRole('checkbox', { name: 'Les oppgaver' }).uncheck();
            await page.getByRole('checkbox', { name: 'Les personer' }).check();
            await page.getByRole('button', { name: 'Lagre tillatelser' }).click();
            await expect(page.getByText('Tillatelsene er lagret.')).toBeVisible();
            expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['read_people']);
            await expect(client.callTool({ name: 'read_tasks', arguments: {} })).rejects.toThrow('Tool read_tasks not found');
        } finally {
            await client.close();
        }
    } finally {
        await page.evaluate(async path => {
            const { tokens } = await (await fetch(path)).json();
            await Promise.all(tokens.map(({ id }) => fetch(`${path}/${id}`, { method: 'DELETE' })));
        }, tokenPath);
    }
});

test('MCP form keeps permission labels beside their checkboxes on a narrow screen', async ({ page }) => {
    await page.goto('/settings');
    await page.getByRole('button', { name: 'MCP', exact: true }).click();
    await page.setViewportSize({ width: 375, height: 850 });
    const form = page.locator('[data-mcp-form]');
    await expect(form.getByRole('button', { name: 'Generer token' })).toBeEnabled();
    for (const label of ['Søk etter notater', 'Les notater']) {
        const checkbox = form.getByRole('checkbox', { name: label });
        const text = form.getByText(label, { exact: true });
        const [control, caption] = await Promise.all([checkbox.boundingBox(), text.boundingBox()]);
        expect(control.x + control.width).toBeLessThanOrEqual(caption.x);
        expect(control.y + control.height / 2).toBeGreaterThan(caption.y);
        expect(control.y + control.height / 2).toBeLessThan(caption.y + caption.height);
    }
    expect(await form.evaluate(el => el.scrollWidth)).toBe(await form.evaluate(el => el.clientWidth));
    const contextSave = page.getByRole('button', { name: '💾 Lagre', exact: true, includeHidden: true });
    await expect(contextSave).toBeHidden();
    await page.getByRole('button', { name: 'Generelt', exact: false }).press('Enter');
    await expect(contextSave).toBeVisible();
});

test('goal writes require local approval and reject stale or revoked requests', async ({ page, request, baseURL }) => {
    const tokenPath = '/api/contexts/playwright/mcp-tokens';
    const approvalsPath = '/api/contexts/playwright/mcp-approvals';
    const client = new Client({ name: 'goal-write-test', version: '1' });
    let goalId;
    await page.goto('/settings');
    await page.getByRole('button', { name: 'MCP', exact: true }).click();
    await page.getByLabel('Tokennavn').fill('Goal writer');
    await page.getByRole('checkbox', { name: 'Opprett og endre mål' }).check();
    await page.getByRole('button', { name: 'Generer token' }).click();
    await expect(page.getByLabel('Nytt MCP-token')).toHaveValue(/^wnmcp\./);
    const token = await page.getByLabel('Nytt MCP-token').inputValue();
    try {
        await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', baseURL), {
            requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }));
        const call = arguments_ => client.callTool({ name: 'write_goals', arguments: arguments_ });
        const created = (await call({ action: 'create', data: { title: 'Approval goal' } })).structuredContent;
        expect(created.status).toBe('pending');
        expect((await (await request.get('/api/goals')).json()).some(goal => goal.title === 'Approval goal')).toBe(false);
        expect((await request.post(`${approvalsPath}/${created.requestId}`, { data: { decision: 'approve' } })).status()).toBe(403);
        await page.getByRole('button', { name: 'Oppdater forespørsler' }).click();
        await expect(page.getByText('Goal writer: Opprett mål')).toBeVisible();
        await page.getByRole('button', { name: 'Godkjenn', exact: true }).click();
        await expect(page.getByText('Ingen forespørsler venter.')).toBeVisible();
        const completed = (await call({ action: 'status', requestId: created.requestId })).structuredContent;
        expect(completed.status).toBe('approved');
        goalId = completed.result.goal.id;
        expect((await (await request.get('/api/goals')).json()).find(goal => goal.id === goalId).title).toBe('Approval goal');
        const replay = await page.evaluate(async ({ path, id }) => (await fetch(`${path}/${id}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision: 'approve' }),
        })).status, { path: approvalsPath, id: created.requestId });
        expect(replay).toBe(409);

        const stale = (await call({ action: 'update', id: goalId, data: { title: 'Stale change' } })).structuredContent;
        expect(stale?.status).toBe('pending');
        expect((await request.put(`/api/goals/${goalId}`, { data: { title: 'Changed locally' } })).ok()).toBe(true);
        expect((await (await request.get(approvalsPath)).json()).requests.map(item => item.requestId)).toContain(stale.requestId);
        await page.getByRole('button', { name: 'Oppdater forespørsler' }).click();
        await page.getByRole('button', { name: 'Godkjenn', exact: true }).click();
        await expect(page.getByText('Goals changed; submit a new request')).toBeVisible();
        expect((await call({ action: 'status', requestId: stale.requestId })).structuredContent.status).toBe('failed');
        expect((await (await request.get('/api/goals')).json()).find(goal => goal.id === goalId).title).toBe('Changed locally');

        const revoked = (await call({ action: 'update', id: goalId, data: { title: 'Revoked change' } })).structuredContent;
        page.once('dialog', dialog => dialog.accept());
        await page.getByRole('button', { name: 'Tilbakekall: Goal writer' }).click();
        await expect(page.getByText('Tokenet er tilbakekalt.')).toBeVisible();
        await page.getByRole('button', { name: 'Oppdater forespørsler' }).click();
        await page.getByRole('button', { name: 'Godkjenn', exact: true }).click();
        await expect(page.getByText('Write permission is no longer available')).toBeVisible();
        expect((await (await request.get('/api/goals')).json()).find(goal => goal.id === goalId).title).toBe('Changed locally');
        expect(revoked.status).toBe('pending');
    } finally {
        await client.close();
        if (goalId) await request.delete(`/api/goals/${goalId}`);
        await page.evaluate(async path => {
            const { tokens } = await (await fetch(path)).json();
            await Promise.all(tokens.map(({ id }) => fetch(`${path}/${id}`, { method: 'DELETE' })));
        }, tokenPath);
    }
});

test('goal approvals expire, are context-bound, and cannot be replayed after rejection', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'week-notes-approval-'));
    try {
        await fs.mkdir(path.join(root, '.git'));
        const { id } = generateToken(root, 'first', { name: 'Test', tools: ['write_goals'] });
        let time = 0;
        const core = {
            dataDir: () => root, runWithDataContext: (_, fn) => fn(),
            loadGoals: () => [], readJsonBody, saveGoals: () => { throw new Error('Unexpected save'); },
        };
        const approvals = createMcpApprovals(core, { now: () => time });
        const rejected = approvals.submit('first', id, { action: 'create', data: { title: 'Rejected' } });
        expect(approvals.list('other')).toEqual([]);
        await expect(approvals.decide('other', rejected.requestId, 'approve')).rejects.toThrow('not found');
        expect((await approvals.decide('first', rejected.requestId, 'reject')).status).toBe('rejected');
        await expect(approvals.decide('first', rejected.requestId, 'approve')).rejects.toThrow('no longer pending');
        const external = approvals.submit('first', id, { action: 'create', data: { title: 'External edit' } });
        await fs.writeFile(path.join(root, 'goals.json'), JSON.stringify([{ id: 'outside', title: 'External' }]));
        await expect(approvals.decide('first', external.requestId, 'approve')).rejects.toThrow('changed on disk');
        await fs.unlink(path.join(root, 'goals.json'));
        const expired = approvals.submit('first', id, { action: 'create', data: { title: 'Expired' } });
        time += 10 * 60 * 1000;
        await expect(approvals.decide('first', expired.requestId, 'approve')).rejects.toThrow('not found');
        expect(() => approvals.submit('first', id, { action: 'status', requestId: expired.requestId })).toThrow('expired');
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
});

test('note, task and meeting writes require approval and all affected permissions', async ({ page, request, baseURL }) => {
    const tokenPath = '/api/contexts/playwright/mcp-tokens';
    const approvalsPath = '/api/contexts/playwright/mcp-approvals';
    const headers = { Origin: baseURL, 'Sec-Fetch-Site': 'same-origin' };
    const tokenResponse = await request.post(tokenPath, {
        headers, data: { name: 'Write test', tools: ['write_notes', 'write_tasks', 'write_meetings'] },
    });
    expect(tokenResponse.status()).toBe(201);
    const record = await tokenResponse.json();
    const client = new Client({ name: 'write-test', version: '1' });
    const call = (name, args) => client.callTool({ name, arguments: args });
    let taskId, meetingId;
    try {
        await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', baseURL), {
            requestInit: { headers: { Authorization: `Bearer ${record.token}` } },
        }));
        const denied = await call('write_tasks', { action: 'create', data: { text: 'Task for @brandnewperson' } });
        expect(denied.isError).toBe(true);
        expect(JSON.stringify(denied.content)).toContain('write_people');
        expect((await (await request.get(approvalsPath)).json()).requests).toEqual([]);
        expect((await request.put(`${tokenPath}/${record.id}`, {
            headers, data: { name: record.name, tools: [...record.tools, 'write_people'] },
        })).ok()).toBe(true);
        await page.goto('/settings');
        await page.getByRole('button', { name: 'MCP', exact: true }).click();
        const approve = async (tool, args, heading) => {
            const proposed = await call(tool, args);
            expect(proposed.isError).not.toBe(true);
            expect(proposed.structuredContent.status).toBe('pending');
            await page.getByRole('button', { name: 'Oppdater forespørsler' }).click();
            await expect(page.getByText(`Write test: ${heading}`)).toBeVisible();
            await page.getByRole('button', { name: 'Godkjenn', exact: true }).click();
            await expect(page.getByText('Ingen forespørsler venter.')).toBeVisible();
            const result = await call(tool, { action: 'status', requestId: proposed.structuredContent.requestId });
            expect(result.structuredContent.status).toBe('approved');
            return result.structuredContent.result;
        };
        const taskResult = await approve('write_tasks', {
            action: 'create', data: { text: 'Task for @brandnewperson', week: '2026-W51' },
        }, 'Opprett oppgave');
        taskId = taskResult.task.id;
        expect((await (await request.get('/api/people')).json()).some(person => person.key === 'brandnewperson')).toBe(true);
        await approve('write_tasks', { action: 'update', id: taskId, data: { text: 'Changed task' } }, 'Endre oppgave');
        expect((await (await request.get('/api/tasks')).json()).find(task => task.id === taskId).text).toBe('Changed task');
        await approve('write_tasks', { action: 'set_done', id: taskId, done: true }, 'Endre status for oppgave');
        expect((await (await request.get('/api/tasks')).json()).find(task => task.id === taskId).done).toBe(true);
        await approve('write_tasks', { action: 'set_done', id: taskId, done: false }, 'Endre status for oppgave');
        expect((await (await request.get('/api/tasks')).json()).find(task => task.id === taskId).done).toBe(false);
        await approve('write_notes', {
            action: 'create', week: '2026-W51', file: 'mcp-write-test.md', content: `# Test\n{{!${taskId}}}`,
            title: 'MCP note title', tags: ['mcp-test'],
        }, 'Opprett notat');
        expect((await (await request.get('/api/tasks')).json()).find(task => task.id === taskId).done).toBe(true);
        const noteMeta = await (await request.get('/api/notes/2026-W51/mcp-write-test.md/meta')).json();
        expect(noteMeta.title).toBe('MCP note title');
        expect(noteMeta.tags).toContain('mcp-test');
        await approve('write_notes', {
            action: 'update', week: '2026-W51', file: 'mcp-write-test.md', content: '# Updated',
        }, 'Endre notat');
        expect((await (await request.get('/api/tasks')).json()).find(task => task.id === taskId).noteRefs || [])
            .not.toContain('2026-W51/mcp-write-test.md');
        const duplicate = await call('write_notes', {
            action: 'create', week: '2026-W51', file: 'mcp-write-test.md', content: 'Must not overwrite',
        });
        expect(duplicate.isError).toBe(true);
        const meeting = await approve('write_meetings', {
            action: 'create', data: { date: '2026-12-18', title: 'MCP meeting' },
        }, 'Opprett møte');
        meetingId = meeting.meeting.id;
        await approve('write_meetings', { action: 'update', id: meetingId, data: { title: 'Updated meeting' } }, 'Endre møte');
        expect((await (await request.get('/api/meetings')).json()).find(item => item.id === meetingId).title).toBe('Updated meeting');
    } finally {
        await client.close();
        if (meetingId) await request.delete(`/api/meetings/${meetingId}`);
        if (taskId) await request.delete(`/api/tasks/${taskId}`);
        await page.request.delete(`${tokenPath}/${record.id}`, { headers });
    }
});

test('note approval rechecks task grants and state without deleting recovery files', async ({ page, request, baseURL }) => {
    const tokenPath = '/api/contexts/playwright/mcp-tokens';
    const approvalPath = '/api/contexts/playwright/mcp-approvals';
    const headers = { Origin: baseURL, 'Sec-Fetch-Site': 'same-origin' };
    const task = (await (await request.post('/api/tasks', { data: { text: 'Note approval task' } })).json())
        .find(item => item.text === 'Note approval task');
    const token = await (await request.post(tokenPath, {
        headers, data: { name: 'Notes test', tools: ['write_notes'] },
    })).json();
    const client = new Client({ name: 'note-approval-test', version: '1' });
    const input = { action: 'create', week: '2026-W51', file: 'mcp-approval-recovery.md', content: `{{!${task.id}}}` };
    const call = args => client.callTool({ name: 'write_notes', arguments: args });
    const setTools = tools => request.put(`${tokenPath}/${token.id}`, { headers, data: { name: token.name, tools } });
    const decide = id => page.evaluate(async ({ path, id }) => (await fetch(`${path}/${id}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision: 'approve' }),
    })).status, { path: approvalPath, id });
    try {
        await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', baseURL), {
            requestInit: { headers: { Authorization: `Bearer ${token.token}` } },
        }));
        const denied = await call(input);
        expect(denied.isError).toBe(true);
        expect(JSON.stringify(denied.content)).toContain('write_tasks');
        await setTools(['write_notes', 'write_tasks']);
        const revoked = (await call(input)).structuredContent;
        const preview = (await (await request.get(approvalPath)).json()).requests.find(item => item.requestId === revoked.requestId);
        expect(preview.effects.closedTasks).toEqual([{ id: task.id, text: task.text }]);
        await page.goto('/settings');
        await setTools(['write_notes']);
        expect(await decide(revoked.requestId)).toBe(409);
        expect((await (await request.get('/api/tasks')).json()).find(item => item.id === task.id).done).toBe(false);
        await setTools(['write_notes', 'write_tasks']);
        const stale = (await call(input)).structuredContent;
        await request.put(`/api/tasks/${task.id}`, { data: { text: 'Changed while pending' } });
        expect(await decide(stale.requestId)).toBe(409);
        await request.post('/api/save', { data: { folder: input.week, file: input.file, content: 'Unsaved recovery', autosave: true } });
        const pending = (await call(input)).structuredContent;
        expect(await decide(pending.requestId)).toBe(200);
        const recovery = await (await request.get(`/api/save/autosave?folder=${input.week}&file=${input.file}`)).json();
        expect(recovery).toMatchObject({ exists: true, content: 'Unsaved recovery' });
        const savedTask = (await (await request.get('/api/tasks')).json()).find(item => item.id === task.id);
        expect(savedTask.done).toBe(true);
        expect(savedTask.noteRefs).toContain(`${input.week}/${input.file}`);
        const largeFile = 'mcp-approval-large.md';
        await request.post('/api/save', { data: { folder: input.week, file: largeFile, content: 'x'.repeat(70 * 1024) } });
        const large = await call({ action: 'update', week: input.week, file: largeFile, content: 'replacement' });
        expect(large.isError).toBe(true);
        expect(JSON.stringify(large.content)).toContain('preview exceeds 64 KiB');
    } finally {
        await client.close();
        await request.delete(`/api/tasks/${task.id}`);
        await request.delete(`${tokenPath}/${token.id}`, { headers });
    }
});

test('meeting writes reject closed occurrences and note writes reject linked storage', async ({ request, baseURL }) => {
    const tokenPath = '/api/contexts/playwright/mcp-tokens';
    const headers = { Origin: baseURL, 'Sec-Fetch-Site': 'same-origin' };
    const series = await (await request.post('/api/meeting-series', { data: { title: 'Closed MCP series' } })).json();
    const meeting = await (await request.post('/api/meetings', {
        data: { seriesId: series.series.id, date: '2026-12-18' },
    })).json();
    await request.post(`/api/meetings/${meeting.meeting.id}/close`);
    const token = await (await request.post(tokenPath, {
        headers, data: { name: 'Closed test', tools: ['write_meetings'] },
    })).json();
    const client = new Client({ name: 'closed-test', version: '1' });
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'week-notes-linked-'));
    try {
        await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', baseURL), {
            requestInit: { headers: { Authorization: `Bearer ${token.token}` } },
        }));
        const result = await client.callTool({ name: 'write_meetings', arguments: {
            action: 'update', id: meeting.meeting.id, data: { title: 'Must not change' },
        } });
        expect(result.isError).toBe(true);
        expect(JSON.stringify(result.content)).toContain('read-only');
        await fs.symlink(root, path.join(root, 'tasks'), 'dir');
        const core = { dataDir: () => root, runWithDataContext: (_, fn) => fn() };
        expect(() => prepareWrite(core, 'test', 'tasks', { action: 'create', data: { text: 'No links' } }))
            .toThrow('Invalid or linked storage path');
        await fs.unlink(path.join(root, 'tasks'));
        await fs.symlink(root, path.join(root, '2026-W51'), 'dir');
        const noteCore = { ...core, loadCollection: () => [] };
        expect(() => prepareWrite(noteCore, 'test', 'notes', {
            action: 'create', week: '2026-W51', file: 'test.md', content: 'No links',
        })).toThrow('Invalid or linked storage path');
    } finally {
        await client.close();
        await request.delete(`/api/meetings/${meeting.meeting.id}`);
        await request.delete(`/api/meeting-series/${series.series.id}`);
        await request.delete(`${tokenPath}/${token.id}`, { headers });
        await fs.rm(root, { recursive: true, force: true });
    }
});

test.describe('configured MCP endpoint', () => {
    const week = '2026-W51';
    const markdown = 'x'.repeat(11999) + '🙂\nFinal line';
    let root, server, endpoint, headers, otherToken;

    test.beforeAll(async () => {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'week-notes-mcp-'));
        for (const context of ['reading', 'other']) {
            await fs.mkdir(path.join(root, context, week), { recursive: true });
            await fs.mkdir(path.join(root, context, '.git'));
        }
        const notes = path.join(root, 'reading', week);
        const privateNote = path.join(root, 'other', week, 'private.md');
        await fs.writeFile(privateNote, 'Roadmap private');
        await fs.writeFile(path.join(notes, 'a.md'), '# Roadmap\nSaved content');
        await fs.writeFile(path.join(notes, 'roadmap-long.md'), markdown);
        await fs.writeFile(path.join(notes, 'summarize.md'), 'Roadmap summary');
        await fs.writeFile(path.join(notes, '.draft.md'), 'Roadmap draft');
        await fs.writeFile(path.join(notes, 'oversized.md'), 'x'.repeat(256 * 1024 + 1));
        await fs.mkdir(path.join(root, 'reading', 'notes-meta', week), { recursive: true });
        await fs.writeFile(path.join(root, 'reading', 'notes-meta.json'), JSON.stringify({
            [`${week}/a.md`]: { icon: 'legacy' }, [`${week}/roadmap-long.md`]: { icon: 'legacy' },
        }));
        await fs.writeFile(path.join(root, 'reading', 'notes-meta', week, 'a.md.json'), JSON.stringify({ tags: ['planning'] }));
        await fs.symlink(privateNote, path.join(notes, 'roadmap-link.md'));
        await fs.symlink(path.dirname(privateNote), path.join(root, 'reading', '2026-W50'), 'dir');
        const core = { dataDir: id => path.join(root, id), listContexts: () => ['reading', 'other'] };
        const { token } = generateToken(core.dataDir('reading'), 'reading', { name: 'Reading test', tools: ['search_notes', 'read_note'] });
        otherToken = generateToken(core.dataDir('other'), 'other', { name: 'Other test', tools: ['search_notes'] }).token;
        headers = { Authorization: `Bearer ${token}`, Cookie: 'wn_ctx=other' };
        const handler = createMcpRoute({ core });
        server = http.createServer(handler);
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        endpoint = new URL(`http://127.0.0.1:${server.address().port}/mcp`);
    });

    test.afterAll(async () => {
        if (server) await new Promise(resolve => server.close(resolve));
        if (root) await fs.rm(root, { recursive: true, force: true });
    });

    test('an MCP client discovers, searches and reads only saved notes in the configured context', async () => {
        const client = new Client({ name: 'week-notes-test', version: '1.0.0' }, {
            versionNegotiation: { mode: { pin: '2026-07-28' } },
        });

        const transport = new StreamableHTTPClientTransport(endpoint, { requestInit: { headers } });
        try {
            await client.connect(transport);
            const { tools } = await client.listTools();
            expect(tools.map(tool => tool.name).sort()).toEqual(['read_note', 'search_notes']);
            expect(tools.every(tool => tool.annotations.readOnlyHint && tool.outputSchema)).toBe(true);
            const call = (name, args) => client.callTool({ name, arguments: args });
            const results = await call('search_notes', { query: '  ROADMAP ', week, limit: 1 });
            expect(results.structuredContent).toEqual({
                notes: [{ week, file: 'a.md' }], remaining: 1, truncated: true, skippedOversized: 1,
            });
            expect(JSON.parse(results.content[0].text)).toEqual(results.structuredContent);
            const note = await call('read_note', results.structuredContent.notes[0]);
            expect(note.structuredContent.markdown).toBe('# Roadmap\nSaved content');
            expect(note.structuredContent.metadata).toEqual({ tags: ['planning'] });
            expect((await call('search_notes', { week, limit: 1, offset: 1 })).structuredContent.notes)
                .toEqual([{ week, file: 'oversized.md' }]);

            const ref = { week, file: 'roadmap-long.md' };
            const first = (await call('read_note', ref)).structuredContent;
            expect(first).toMatchObject({ truncated: true, nextOffset: 12000 });
            expect(first.metadata).toEqual({ icon: 'legacy' });
            expect(first.markdown.endsWith('🙂')).toBe(true);
            const last = (await call('read_note', { ...ref, offset: first.nextOffset })).structuredContent;
            expect(last).toMatchObject({ truncated: false, nextOffset: null });
            expect(first.markdown + last.markdown).toBe(markdown);

            for (const args of [
                { week, file: 'private.md' }, { week, file: 'roadmap-link.md' },
                { week: '2026-W50', file: 'private.md' }, { week, file: '../private.md' },
                { week, file: '.draft.md' }, { week, file: 'summarize.md' }, { week, file: 'oversized.md' },
            ]) {
                expect((await call('read_note', args)).isError).toBe(true);
            }
            expect((await call('search_notes', { query: 'roadmap', context: 'other' })).isError).toBe(true);
        } finally {
            await client.close();
        }
    });

    test('collection grants expose saved records only in their token context', async () => {
        const collections = ['tasks', 'people', 'meetings', 'meeting-series', 'companies', 'places', 'results', 'teams', 'goals'];
        const reading = path.join(root, 'reading');
        for (const name of collections) {
            const record = { id: name, text: `saved ${name}` };
            await fs.writeFile(path.join(reading, `${name}.json`), JSON.stringify([record]));
        }
        await fs.mkdir(path.join(reading, 'tasks'));
        const task = { id: 'one', text: 'a'.repeat(11990) + '🙂 long task' };
        await fs.writeFile(path.join(reading, 'tasks', 'one.json'), JSON.stringify(task));
        await fs.writeFile(path.join(root, 'other', 'people.json'), JSON.stringify([{ key: 'private' }]));
        const tools = collections.map(name => `read_${name.replace(/-/g, '_')}`);
        const token = generateToken(reading, 'reading', { name: 'Collections test', tools }).token;
        const client = new Client({ name: 'collections-test', version: '1' });
        try {
            await client.connect(new StreamableHTTPClientTransport(endpoint, {
                requestInit: { headers: { Authorization: `Bearer ${token}`, Cookie: 'wn_ctx=other' } },
            }));
            expect((await client.listTools()).tools.map(tool => tool.name).sort()).toEqual([...tools].sort());
            const call = (name, args = {}) => client.callTool({ name, arguments: args });
            for (const name of collections.filter(name => name !== 'tasks')) {
                const result = await call(`read_${name.replace(/-/g, '_')}`);
                expect(JSON.parse(result.structuredContent.json)).toEqual([{ id: name, text: `saved ${name}` }]);
                expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
            }
            const first = (await call('read_tasks')).structuredContent;
            expect(first.truncated).toBe(true);
            const last = (await call('read_tasks', { offset: first.nextOffset })).structuredContent;
            expect(last.truncated).toBe(false);
            expect(JSON.parse(first.json + last.json)).toEqual([task]);
            expect(JSON.parse((await call('read_people', { query: 'private' })).structuredContent.json)).toEqual([]);
            expect(JSON.parse((await call('read_people', { query: 'SAVED PEOPLE' })).structuredContent.json))
                .toEqual([{ id: 'people', text: 'saved people' }]);
            expect((await call('read_people', { context: 'other' })).isError).toBe(true);
            await expect(call('read_note', { week, file: 'a.md' })).rejects.toThrow('Tool read_note not found');
            await fs.writeFile(path.join(reading, 'tasks', 'bad.json'), '{');
            expect((await call('read_tasks')).isError).toBe(true);
            await fs.unlink(path.join(reading, 'tasks', 'bad.json'));
            await fs.symlink(path.join(root, 'other', 'people.json'), path.join(reading, 'tasks', 'link.json'));
            expect((await call('read_tasks')).isError).toBe(true);
        } finally {
            await client.close();
        }
    });

    test('a second context token works without changing the first token or browser context', async () => {
        const client = new Client({ name: 'second-context-test', version: '1' });
        const transport = new StreamableHTTPClientTransport(endpoint, {
            requestInit: { headers: { Authorization: `Bearer ${otherToken}`, Cookie: 'wn_ctx=reading' } },
        });
        try {
            await client.connect(transport);
            const result = await client.callTool({ name: 'search_notes', arguments: { query: 'roadmap' } });
            expect(result.structuredContent.notes).toEqual([{ week, file: 'private.md' }]);
        } finally {
            await client.close();
        }
    });

    test('rejects unauthorized requests, foreign origins and hosts, and oversized or mismatched messages', async () => {
        const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: {
            protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' },
        } };
        const post = (extraHeaders, body = JSON.stringify(init)) => fetch(endpoint, {
            method: 'POST',
            headers: { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', ...extraHeaders },
            body,
        });
        expect((await post({})).status).toBe(401);
        expect((await post({ Authorization: `Bearer ${'x'.repeat(32)}` })).status).toBe(401);
        expect((await post({ ...headers, Origin: 'https://example.test' })).status).toBe(403);
        expect((await post({ ...headers, 'X-Forwarded-For': '127.0.0.1' })).status).toBe(403);
        const badHost = await new Promise((resolve, reject) => {
            http.get(endpoint, { headers: { ...headers, Host: 'example.test' } }, response => {
                response.resume();
                resolve(response.statusCode);
            }).on('error', reject);
        });
        expect(badHost).toBe(403);
        expect((await fetch(endpoint, { headers })).status).toBe(405);
        expect((await post(headers, ' '.repeat(16385))).status).toBe(413);
        const mismatch = await post({
            ...headers, 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list',
        }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
            params: { name: 'search_notes', arguments: { query: 'roadmap' }, _meta: {
                [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
                [CLIENT_INFO_META_KEY]: { name: 'test', version: '1' },
                [CLIENT_CAPABILITIES_META_KEY]: {},
            } } }));
        expect(mismatch.status).toBe(400);
        expect((await mismatch.json()).error.code).toBe(-32020);
        const legacy = new Client({ name: 'legacy-test', version: '1.0.0' });
        try {
            await legacy.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers } }));
            expect((await legacy.listTools()).tools).toHaveLength(2);
        } finally {
            await legacy.close();
        }
    });
});
