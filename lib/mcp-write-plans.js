'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { z } = require('zod/v4');
const { readCollection } = require('./collection-store');
const { isWeek, isNoteFile } = require('./mcp-notes');
const { planMentionPeople, planTaskClosures, planTaskNoteRefs } = require('./save-effects');

const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const shortText = z.string().max(500);
const noteText = z.string().max(12000);
const noteRef = z.string().max(255).refine(value => {
    const parts = value.split('/');
    return parts.length === 2 && isWeek(parts[0]) && isNoteFile(parts[1]);
}, 'Use an ISO week and saved Markdown filename');
const week = z.string().refine(isWeek, 'Use a valid ISO week');
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const taskData = z.strictObject({
    text: shortText.trim().min(1).optional(), note: noteText.optional(),
    week: week.optional(), noteRef: noteRef.optional(), responsible: shortText.optional(),
    participants: z.array(shortText).max(100).nullable().optional(),
    dueDate: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/), z.literal(''), z.null()]).optional(),
    goalId: id.or(z.literal('')).nullable().optional(),
    meetingId: id.or(z.literal('')).nullable().optional(),
    meetingSeriesId: id.or(z.literal('')).nullable().optional(),
    agendaItemId: id.or(z.literal('')).nullable().optional(),
}).refine(value => Object.keys(value).length > 0, 'At least one field is required');
const meetingData = z.strictObject({
    title: shortText.trim().min(1).optional(), date: z.iso.date().optional(),
    endDate: z.union([z.iso.date(), z.literal('')]).optional(),
    start: time.or(z.literal('')).optional(), end: time.or(z.literal('')).optional(),
    durationMinutes: z.number().int().min(1).max(1440).optional(),
    type: shortText.optional(), attendees: z.array(shortText).max(100).optional(),
    location: shortText.optional(), placeKey: shortText.optional(),
    notes: noteText.optional(), minutes: noteText.optional(), noteRef: noteRef.or(z.literal('')).optional(),
    seriesId: id.optional(),
}).refine(value => Object.keys(value).length > 0, 'At least one field is required');
const schemas = {
    tasks: z.strictObject({ action: z.enum(['create', 'update', 'set_done', 'status']), id: id.optional(),
        requestId: z.uuid().optional(), data: taskData.optional(), done: z.boolean().optional() }),
    meetings: z.strictObject({ action: z.enum(['create', 'update', 'status']), id: id.optional(),
        requestId: z.uuid().optional(), data: meetingData.optional() }),
    notes: z.strictObject({ action: z.enum(['create', 'update', 'status']), requestId: z.uuid().optional(),
        week: week.optional(), file: z.string().refine(value => isNoteFile(value) && Buffer.byteLength(value) <= 208,
            'Use a saved Markdown filename of at most 208 UTF-8 bytes').optional(),
        content: noteText.optional(), title: shortText.optional(), type: shortText.optional(),
        presentationStyle: shortText.optional(), tags: z.array(shortText).max(100).optional() }),
};

function assertPath(file, type) {
    let stat;
    try { stat = fs.lstatSync(file); }
    catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
    }
    if (stat.isSymbolicLink() || (type === 'directory' ? !stat.isDirectory() : !stat.isFile())) {
        throw new Error('Invalid or linked storage path');
    }
    return true;
}

function safeCollection(root, name) {
    const dir = path.join(root, name);
    if (assertPath(dir, 'directory')) {
        for (const file of fs.readdirSync(dir).filter(value => value.endsWith('.json'))) {
            assertPath(path.join(dir, file), 'file');
        }
    } else {
        assertPath(`${dir}.json`, 'file');
    }
}

function noteSnapshot(core, root, input) {
    const dir = path.join(root, input.week);
    const dirExists = assertPath(dir, 'directory');
    const file = path.join(dir, input.file);
    const exists = dirExists && assertPath(file, 'file');
    if ((input.action === 'create' && exists) || (input.action === 'update' && !exists)) {
        throw new Error(input.action === 'create' ? 'Note already exists' : 'Note not found');
    }
    let content = null;
    if (exists) {
        if (fs.statSync(file).size > 256 * 1024) throw new Error('Note exceeds the read limit');
        content = fs.readFileSync(file, 'utf8');
    }
    const metaDir = path.join(root, 'notes-meta');
    if (assertPath(metaDir, 'directory')) {
        const weekDir = path.join(metaDir, input.week);
        if (assertPath(weekDir, 'directory')) assertPath(path.join(weekDir, `${input.file}.json`), 'file');
    }
    assertPath(path.join(root, 'notes-meta.json'), 'file');
    const metadata = core.getNoteMeta(input.week, input.file, { fresh: true });
    return { content, metadata };
}

function prepareWrite(core, context, kind, input) {
    return core.runWithDataContext(context, () => {
        const root = core.dataDir(context);
        assertPath(root, 'directory');
        const setDone = kind === 'tasks' && input.action === 'set_done';
        if (input.requestId || (kind === 'notes'
            ? !input.week || !input.file || typeof input.content !== 'string'
            : setDone ? !input.id || typeof input.done !== 'boolean' || input.data !== undefined
                : !input.data || input.done !== undefined || (input.action === 'create' ? !!input.id : !input.id))) {
            throw new Error('Invalid create or update request');
        }
        if (kind === 'tasks' && input.action === 'create' && (!input.data.text || input.data.note !== undefined)) {
            throw new Error('Task creation requires text; set note in a separate update');
        }
        if (kind === 'tasks' && input.action === 'update'
            && (input.data.week !== undefined || input.data.noteRef !== undefined)) {
            throw new Error('Task week and source note cannot be changed');
        }
        if (kind === 'meetings' && input.action === 'create'
            && (!input.data.date || (!input.data.title && !input.data.seriesId) || input.data.minutes !== undefined)) {
            throw new Error('Meeting creation requires date and title or seriesId');
        }
        if (kind === 'meetings' && input.action === 'update'
            && (input.data.seriesId !== undefined || input.data.durationMinutes !== undefined)) {
            throw new Error('Meeting series and duration cannot be changed this way');
        }
        const names = kind === 'notes'
            ? ['tasks', 'people', 'companies', 'teams', 'places', 'results']
            : kind === 'meetings'
                ? ['meetings', 'meeting-series', 'people', 'companies', 'teams']
                : ['tasks', 'people', 'companies', 'teams'];
        const state = {};
        for (const name of names) {
            safeCollection(root, name);
            const cached = core.loadCollection(name);
            const disk = readCollection(root, name);
            if (JSON.stringify(cached) !== JSON.stringify(disk)) throw new Error(`${name} changed on disk; reload the context`);
            state[name] = cached;
        }
        let previous = null;
        if (kind === 'notes') {
            state.note = noteSnapshot(core, root, input);
            previous = input.action === 'create' ? null : state.note;
        } else if (input.action === 'update' || setDone) {
            previous = state[kind].find(item => item.id === input.id && !item.deleted);
            if (!previous) throw new Error(`${kind === 'tasks' ? 'Task' : 'Meeting'} not found`);
            if (setDone && !!previous.done === input.done) throw new Error('Task already has the requested status');
            if (kind === 'meetings' && previous.seriesId && previous.status === 'closed') {
                throw new Error('Closed occurrence is read-only');
            }
        }
        if (kind === 'meetings') {
            state.meetingTypes = core.loadMeetingTypes();
            state.defaultMinutes = core.getDefaultMeetingMinutes();
            if (input.action === 'create' && input.data.seriesId
                && !state['meeting-series'].some(item => item.id === input.data.seriesId)) throw new Error('Meeting series not found');
        }
        if (kind !== 'meetings') state.me = core.getMePersonKey(context);
        const size = Buffer.byteLength(JSON.stringify(state));
        if (size > 2 * 1024 * 1024) throw new Error('Data exceeds the approval limit');

        let texts;
        if (kind === 'notes') texts = [input.content];
        else if (kind === 'tasks' && setDone) texts = [];
        else if (kind === 'tasks') texts = input.action === 'create'
            ? [input.data.text] : [input.data.text || previous.text, input.data.note !== undefined ? input.data.note : previous.note];
        else {
            const series = state['meeting-series'].find(item => item.id === input.data.seriesId);
            texts = input.action === 'create' ? [input.data.title || series?.title, input.data.notes]
                : [input.data.title ?? previous.title, input.data.notes ?? previous.notes, input.data.minutes ?? previous.minutes];
        }
        const people = planMentionPeople(texts.filter(text => typeof text === 'string'),
            state.people, state.companies, state.teams.filter(team => !team.deleted));
        const effects = { people };
        const required = [`write_${kind}`];
        if (people.length) required.push('write_people');
        if (kind === 'notes') {
            const live = state.tasks.filter(task => !task.deleted);
            const closures = planTaskClosures(input.content, live);
            const refs = planTaskNoteRefs(`${input.week}/${input.file}`, input.content, state.tasks);
            effects.closedTasks = [...closures.byMarker, ...closures.byText].map(index => ({ id: live[index].id, text: live[index].text }));
            effects.taskReferences = refs.tasks.filter((task, index) => task !== state.tasks[index])
                .map(task => ({ id: task.id, text: task.text, noteRefs: task.noteRefs }));
            if (effects.closedTasks.length || refs.changed) required.push('write_tasks');
        }
        if (Buffer.byteLength(JSON.stringify({ previous, effects, input })) > 64 * 1024) {
            throw new Error('Approval preview exceeds 64 KiB');
        }
        return { state, previous: structuredClone(previous), effects, required };
    });
}

module.exports = { schemas, prepareWrite };
