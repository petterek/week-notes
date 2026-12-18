'use strict';
const CHECK_APPROVAL = require('../../lib/mcp-approval-guard');
module.exports = function(deps) {
    const fs = require('fs');
    const path = require('path');
    const { randomUUID } = require('node:crypto');
    const { HttpError, sendJson } = require('../../lib/http');
    const { getTaskReferences } = require('../../lib/task-references');
    const _core = deps.core;
    const {
        dataDir, extractMentions, getDataContext, getCurrentYearWeek, getMePersonKey, loadAllTasks,
        loadResults, loadTasks, meetingId, readJsonBody, saveResults, saveTasks,
        setNoteMeta, syncMentions, syncTaskNote,
    } = _core;
    return async function(req, res, ctx) {
        const { pathname, url } = ctx;
    if (pathname === '/api/tasks/merge' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const tasks = loadTasks();
        const src = tasks.find(t => t.id === body.srcId);
        const tgt = tasks.find(t => t.id === body.tgtId);
        if (src && tgt) {
            const parts = [tgt.note, src.text, src.note].filter(Boolean);
            const mergedNote = parts.join('\n');
            syncTaskNote(tgt, mergedNote);
            if (src.comments?.length) {
                tgt.comments = [...(tgt.comments || []), ...src.comments]
                    .sort((a, b) => a.created.localeCompare(b.created));
            }
            const filtered = tasks.filter(t => t.id !== body.srcId);
            // Remove results for deleted src task
            saveResults(loadResults().filter(r => r.taskId !== body.srcId));
            saveTasks(filtered);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(filtered));
        } else {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Task not found' }));
        }
        return;
    }

    // API: reorder tasks
    if (pathname === '/api/tasks/reorder' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const ids = body.ids;
        const tasks = loadTasks();
        const ordered = ids.map(id => tasks.find(t => t.id === id)).filter(Boolean);
        const rest = tasks.filter(t => !ids.includes(t.id));
        saveTasks([...ordered, ...rest]);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
    }

    if (pathname === '/api/tasks' && req.method === 'GET') {
        const all = url.searchParams.get('all');
        const includeDeleted = all === '1' || all === 'true';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(includeDeleted ? loadAllTasks() : loadTasks()));
        return;
    }

    const referencesMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/references$/);
    if (referencesMatch && req.method === 'GET') {
        const task = loadTasks().find(t => t.id === referencesMatch[1]);
        if (!task) throw new HttpError(404, 'Task not found');
        sendJson(res, 200, getTaskReferences(task, _core));
        return;
    }

    const commentMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/comments$/);
    if (commentMatch && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (!body || Array.isArray(body) || typeof body.text !== 'string' || !body.text.trim()) {
            throw new HttpError(400, 'Comment text must be a non-empty string');
        }
        const tasks = loadAllTasks();
        const task = tasks.find(t => t.id === commentMatch[1] && !t.deleted);
        if (!task) throw new HttpError(404, 'Task not found');
        if (task.comments !== undefined && !Array.isArray(task.comments)) {
            throw new Error(`Invalid comment history for task ${task.id}`);
        }
        task.comments = [...(task.comments || []), {
            id: randomUUID(),
            text: body.text.trim(),
            created: new Date().toISOString(),
        }];
        saveTasks(tasks);
        sendJson(res, 200, tasks.filter(t => !t.deleted));
        return;
    }

    // API: add task
    if (pathname === '/api/tasks' && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (req[CHECK_APPROVAL]) req[CHECK_APPROVAL]();
        const tasks = loadAllTasks();
        const meKey = getMePersonKey(getDataContext()) || '';
        const task = {
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
            text: body.text,
            done: false,
            created: new Date().toISOString(),
            week: body.week || getCurrentYearWeek(),
        };
        if (typeof body.noteRef === 'string' && /^[^/]+\/[^/]+\.md$/.test(body.noteRef.trim())) {
            task.noteRef = body.noteRef.trim();
        }
        if (meKey) task.author = meKey;
        // Responsible: explicit body value wins. Otherwise extract the first
        // @mention from the task text (skipping @me). Falls back to @me.
        // Mentions: first = responsible, rest = participants
        const allMentions = extractMentions(body.text || '').map(m => m.toLowerCase());
        if (typeof body.responsible === 'string') {
            const r = body.responsible.trim();
            if (r) task.responsible = r;
        } else {
            const firstOther = allMentions.find(m => m !== meKey.toLowerCase());
            if (firstOther) {
                task.responsible = firstOther;
            } else if (meKey) {
                task.responsible = meKey;
            }
        }
        if (typeof body.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(body.dueDate.trim())) {
            task.dueDate = body.dueDate.trim();
        }
        if (typeof body.goalId === 'string' && body.goalId.trim()) {
            task.goalId = body.goalId.trim();
        }
        if (typeof body.meetingSeriesId === 'string' && body.meetingSeriesId.trim()) {
            task.meetingSeriesId = body.meetingSeriesId.trim();
        }
        if (typeof body.meetingId === 'string' && body.meetingId.trim()) {
            task.meetingId = body.meetingId.trim();
        }
        if (typeof body.agendaItemId === 'string' && body.agendaItemId.trim()) {
            task.agendaItemId = body.agendaItemId.trim();
        }
        // Participants: explicit array wins, otherwise remaining @mentions (after responsible)
        if (Array.isArray(body.participants)) {
            task.participants = [...new Set(body.participants.map(p => p.trim().toLowerCase()).filter(Boolean))];
        } else if (allMentions.length > 1) {
            const responsible = task.responsible || '';
            const rest = allMentions.filter(m => m !== responsible);
            if (rest.length) task.participants = [...new Set(rest)];
        }
        tasks.push(task);
        saveTasks(tasks);
        syncMentions(body.text);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(tasks.filter(t => !t.deleted)));
        return;
    }

    // API: edit task text / note / responsible / dueDate
    const editTaskMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
    if (editTaskMatch && req.method === 'PUT') {
        const body = await readJsonBody(req);
        if (req[CHECK_APPROVAL]) req[CHECK_APPROVAL]();
        const tasks = loadAllTasks();
        const task = tasks.find(t => t.id === editTaskMatch[1] && !t.deleted);
        if (task) {
            if (body.text) task.text = body.text.trim();
            if (typeof body.responsible === 'string') {
                const r = body.responsible.trim();
                if (r) task.responsible = r;
                else delete task.responsible;
            }
            if (typeof body.dueDate === 'string') {
                const d = body.dueDate.trim();
                if (!d) delete task.dueDate;
                else if (/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(d)) task.dueDate = d;
            } else if (body.dueDate === null) {
                delete task.dueDate;
            }
            if (body.note !== undefined) syncTaskNote(task, body.note);
            else syncMentions(task.text, task.note);
            if (body.goalId === null || body.goalId === '') {
                delete task.goalId;
            } else if (typeof body.goalId === 'string' && body.goalId.trim()) {
                task.goalId = body.goalId.trim();
            }
            if (body.meetingSeriesId === null || body.meetingSeriesId === '') {
                delete task.meetingSeriesId;
            } else if (typeof body.meetingSeriesId === 'string' && body.meetingSeriesId.trim()) {
                task.meetingSeriesId = body.meetingSeriesId.trim();
            }
            if (body.meetingId === null || body.meetingId === '') {
                delete task.meetingId;
            } else if (typeof body.meetingId === 'string' && body.meetingId.trim()) {
                task.meetingId = body.meetingId.trim();
            }
            if (body.agendaItemId === null || body.agendaItemId === '') {
                delete task.agendaItemId;
            } else if (typeof body.agendaItemId === 'string' && body.agendaItemId.trim()) {
                task.agendaItemId = body.agendaItemId.trim();
            }
            // Participants: explicit array sets/replaces; null clears
            if (Array.isArray(body.participants)) {
                const ps = [...new Set(body.participants.map(p => p.trim().toLowerCase()).filter(Boolean))];
                if (ps.length) task.participants = ps;
                else delete task.participants;
            } else if (body.participants === null) {
                delete task.participants;
            }
            saveTasks(tasks);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(tasks.filter(t => !t.deleted)));
        return;
    }

    // API: toggle task
    const toggleMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/toggle$/);
    if (toggleMatch && req.method === 'PUT') {
        const body = await readJsonBody(req);
        if (req[CHECK_APPROVAL]) req[CHECK_APPROVAL]();
        const comment = (body.comment || '').trim();
        const tasks = loadAllTasks();
        const task = tasks.find(t => t.id === toggleMatch[1] && !t.deleted);
        if (task) {
            task.done = !task.done;
            const now = new Date();
            const dateStr = now.toISOString().slice(0, 10);
            if (task.done) {
                task.completedAt = now.toISOString();
                task.completedWeek = getCurrentYearWeek();
                const meKey = getMePersonKey(getDataContext());
                if (meKey) task.completedBy = meKey;
            } else {
                delete task.completedAt;
                delete task.completedWeek;
                delete task.completedBy;
            }
            if (task.done && comment) {
                const week = task.completedWeek || task.week || getCurrentYearWeek();
                const cleanComment = comment;
                const fileName = `oppgave-${task.id}.md`;
                fs.mkdirSync(path.join(dataDir(), week), { recursive: true });
                fs.writeFileSync(path.join(dataDir(), week, fileName),
                    `# ✅ ${task.text}\n\n${cleanComment}\n\n---\n*Fullført: ${dateStr}*\n`, 'utf-8');
                task.commentFile = `${week}/${fileName}`;
                const meTask = getMePersonKey(getDataContext());
                const taskMeta = { type: 'task', created: now.toISOString() };
                if (meTask) { taskMeta.createdBy = meTask; taskMeta.lastSavedBy = meTask; }
                setNoteMeta(week, fileName, taskMeta);
            }
        }
        saveTasks(tasks);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(tasks.filter(t => !t.deleted)));
        return;
    }

    // API: close (or reopen) a task from a rendered note view, also
    // flipping the {{?<id>}} ↔ {{!<id>}} marker in the source note file
    // so the rendered checkbox state persists.
    const closeFromNoteMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/close-from-note$/);
    if (closeFromNoteMatch && req.method === 'POST') {
        const id = closeFromNoteMatch[1];
        const body = await readJsonBody(req);
        const wantDone = body.done !== undefined ? !!body.done : true;
        const comment = (typeof body.comment === 'string') ? body.comment.trim() : '';
        const tasks = loadTasks();
        const task = tasks.find(t => t.id === id);
        if (!task) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Task not found' }));
            return;
        }
        task.done = wantDone;
        if (wantDone) {
            task.completedAt = new Date().toISOString();
            task.completedWeek = getCurrentYearWeek();
            const meKey = getMePersonKey(getDataContext());
            if (meKey) task.completedBy = meKey;
        } else {
            delete task.completedAt;
            delete task.completedWeek;
            delete task.completedBy;
        }
        // Optional completion comment: create the same oppgave-<id>.md
        // sidecar note as POST /api/tasks/:id/toggle does.
        if (wantDone && comment) {
            const week = task.completedWeek || task.week || getCurrentYearWeek();
            const cleanComment = comment;
            const fileName = `oppgave-${task.id}.md`;
            const dateStr = new Date().toISOString().slice(0, 10);
            fs.mkdirSync(path.join(dataDir(), week), { recursive: true });
            fs.writeFileSync(path.join(dataDir(), week, fileName),
                `# ✅ ${task.text}\n\n${cleanComment}\n\n---\n*Fullført: ${dateStr}*\n`, 'utf-8');
            task.commentFile = `${week}/${fileName}`;
            const meKey = getMePersonKey(getDataContext());
            const taskMeta = { type: 'task', created: new Date().toISOString() };
            if (meKey) { taskMeta.createdBy = meKey; taskMeta.lastSavedBy = meKey; }
            setNoteMeta(week, fileName, taskMeta);
        }
        saveTasks(tasks);
        // Flip the marker in the source file when noteRef is set.
        let noteUpdated = false;
        if (task.noteRef && /^[^/]+\/[^/]+\.md$/.test(task.noteRef)) {
            const filePath = path.join(dataDir(), task.noteRef);
            try {
                if (fs.existsSync(filePath)) {
                    let content = fs.readFileSync(filePath, 'utf-8');
                    const fromKind = wantDone ? '?' : '!';
                    const toKind = wantDone ? '!' : '?';
                    const re = new RegExp(`\\{\\{\\${fromKind}\\s*${id}\\s*\\}\\}`, 'g');
                    const next = content.replace(re, `{{${toKind}${id}}}`);
                    if (next !== content) {
                        fs.writeFileSync(filePath, next, 'utf-8');
                        noteUpdated = true;
                    }
                }
            } catch (e) { /* non-fatal */ }
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, task, noteUpdated }));
        return;
    }
    const deleteMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
    if (deleteMatch && req.method === 'DELETE') {
        const all = loadAllTasks();
        const id = deleteMatch[1];
        const idx = all.findIndex(t => t.id === id);
        if (idx >= 0) {
            all[idx] = { ...all[idx], deleted: true, deletedAt: new Date().toISOString() };
            saveTasks(all);
        }
        // Remove results for deleted task
        saveResults(loadResults().filter(r => r.taskId !== id));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(loadTasks()));
        return;
    }
    };
};
