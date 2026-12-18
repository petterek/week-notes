'use strict';

const { randomUUID, createHash } = require('node:crypto');
const { Readable } = require('node:stream');
const { z } = require('zod/v4');
const { listTokens } = require('./mcp-tokens');
const { readCollection } = require('./collection-store');
const createGoalsRoute = require('../routes/api/goals');
const createTasksRoute = require('../routes/api/tasks');
const createMeetingsRoute = require('../routes/api/meetings');
const createMiscRoute = require('../routes/api/misc');
const { schemas, prepareWrite } = require('./mcp-write-plans');

const CHECK_APPROVAL = require('./mcp-approval-guard');
const TTL_MS = 10 * 60 * 1000;
const MAX_PENDING = 100;
const goalFields = z.strictObject({
    title: z.string().trim().min(1).max(500).optional(),
    description: z.string().max(8000).optional(),
    status: z.enum(['active', 'achieved', 'abandoned']).optional(),
    targetDate: z.union([z.iso.date(), z.literal(''), z.null()]).optional(),
    targetValue: z.number().finite().nullable().optional(),
    currentValue: z.number().finite().nullable().optional(),
    unit: z.string().max(16).nullable().optional(),
}).refine(value => Object.keys(value).length > 0, 'At least one field is required');
const inputSchema = z.strictObject({
    action: z.enum(['create', 'update', 'status']),
    id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).optional(),
    requestId: z.uuid().optional(),
    data: goalFields.optional(),
});

function createMcpApprovals(core, { now = Date.now } = {}) {
    const entries = new Map();
    const goalRoute = createGoalsRoute({ core });
    const routes = { tasks: createTasksRoute({ core }), meetings: createMeetingsRoute({ core }), notes: createMiscRoute({ core }) };
    const prune = () => {
        for (const [id, entry] of entries) {
            if (entry.expiresAt <= now()) entries.delete(id);
        }
    };
    const withContext = (context, fn) => core.runWithDataContext(context, fn);
    const snapshot = context => withContext(context, () => {
        const goals = core.loadGoals();
        const json = JSON.stringify(goals);
        if (Buffer.byteLength(json) > 2 * 1024 * 1024) throw new Error('Goals exceed approval limit');
        if (JSON.stringify(readCollection(core.dataDir(context), 'goals')) !== json) {
            throw new Error('Goals changed on disk; reload the context before requesting approval');
        }
        return { goals, hash: createHash('sha256').update(json).digest('hex') };
    });
    const missingPermissions = entry => {
        const token = listTokens(core.dataDir(entry.context)).find(item => item.id === entry.tokenId);
        return entry.required.filter(permission => !token?.tools.includes(permission));
    };
    const status = entry => ({ requestId: entry.id, status: entry.status, expiresAt: new Date(entry.expiresAt).toISOString(),
        ...(entry.result ? { result: entry.result } : {}) });

    function submit(context, tokenId, input, kind = 'goals') {
        prune();
        if (input.action === 'status') {
            const entry = entries.get(input.requestId);
            if (!entry || entry.context !== context || entry.tokenId !== tokenId || entry.kind !== kind) throw new Error('Request not found or expired');
            return status(entry);
        }
        if (entries.size >= MAX_PENDING) throw new Error('Too many approval requests');
        let current, previous, effects = {}, required;
        if (kind === 'goals') {
            if (!input.data || (input.action === 'create' && (!input.data.title || input.id))
                || (input.action === 'update' && !input.id) || input.requestId) {
                throw new Error('Provide data and a title for create, or an id for update');
            }
            current = snapshot(context);
            previous = input.action === 'update' ? current.goals.find(goal => goal.id === input.id) : null;
            if (input.action === 'update' && !previous) throw new Error('Goal not found');
            required = ['write_goals'];
        } else {
            const plan = prepareWrite(core, context, kind, input);
            current = { hash: createHash('sha256').update(JSON.stringify(plan.state)).digest('hex') };
            previous = plan.previous;
            effects = plan.effects;
            required = plan.required;
        }
        const entry = {
            id: randomUUID(), context, tokenId, kind, action: input.action, goalId: input.id,
            input: structuredClone(input), data: structuredClone(kind === 'notes'
                ? Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'action' && key !== 'requestId'))
                : input.action === 'set_done' ? { done: input.done } : input.data),
            previous: structuredClone(previous), effects: structuredClone(effects), required,
            hash: current.hash, expiresAt: now() + TTL_MS, status: 'pending',
        };
        const missing = missingPermissions(entry);
        if (missing.length) throw new Error(`Missing write permissions: ${missing.join(', ')}`);
        entries.set(entry.id, entry);
        return status(entry);
    }

    function list(context) {
        prune();
        const tokens = listTokens(core.dataDir(context));
        return [...entries.values()].filter(entry => entry.context === context && entry.status === 'pending')
            .map(entry => ({ ...status(entry), tokenName: tokens.find(token => token.id === entry.tokenId)?.name || 'Tilbakekalt token',
                kind: entry.kind, action: entry.action, goalId: entry.goalId,
                previous: structuredClone(entry.previous), data: structuredClone(entry.data),
                effects: structuredClone(entry.effects), required: entry.required }));
    }

    async function decide(context, id, decision) {
        prune();
        if (!['approve', 'reject'].includes(decision)) throw new Error('Invalid approval decision');
        const entry = entries.get(id);
        if (!entry || entry.context !== context || entry.status !== 'pending') throw new Error('Request not found or no longer pending');
        if (decision === 'reject') {
            entry.status = 'rejected';
            return status(entry);
        }
        entry.status = 'executing';
        try {
            const body = entry.kind === 'notes'
                ? { ...entry.data, folder: entry.input.week }
                : entry.action === 'set_done' ? {} : entry.data;
            const req = Readable.from([Buffer.from(JSON.stringify(body))]);
            req.method = entry.kind === 'notes' || entry.action === 'create' ? 'POST' : 'PUT';
            req[CHECK_APPROVAL] = () => {
                if (entry.expiresAt <= now()) throw new Error('Request expired');
                if (missingPermissions(entry).length) throw new Error('Write permission is no longer available');
                const hash = entry.kind === 'goals' ? snapshot(context).hash
                    : createHash('sha256').update(JSON.stringify(prepareWrite(core, context, entry.kind, entry.input).state)).digest('hex');
                if (hash !== entry.hash) throw new Error(entry.kind === 'goals'
                    ? 'Goals changed; submit a new request' : 'Data changed; submit a new request');
            };
            const base = entry.kind === 'notes' ? '/api/save' : `/api/${entry.kind}`;
            const pathname = entry.kind === 'notes' || entry.action === 'create' ? base
                : `${base}/${entry.goalId}${entry.action === 'set_done' ? '/toggle' : ''}`;
            let code = 200, response = '';
            const res = {
                writeHead(value) { code = value; },
                end(value) { response = value || ''; },
            };
            await withContext(context, () => (entry.kind === 'goals' ? goalRoute : routes[entry.kind])(req, res, { pathname }));
            if (code < 200 || code >= 300) throw new Error(`Save failed (${code}): ${JSON.parse(response).error || 'Request rejected'}`);
            const saved = JSON.parse(response);
            if (entry.kind === 'tasks') {
                const task = entry.action === 'create' ? saved[saved.length - 1] : saved.find(item => item.id === entry.goalId);
                if (!task?.id) throw new Error('Saved task was not returned');
                entry.result = { task: { id: task.id } };
            } else if (entry.kind === 'meetings') {
                if (!saved.meeting?.id) throw new Error('Saved meeting was not returned');
                entry.result = { meeting: { id: saved.meeting.id } };
            } else if (entry.kind === 'notes') {
                entry.result = { week: saved.folder, file: saved.file };
            } else {
                entry.result = saved;
            }
            entry.status = 'approved';
        } catch (error) {
            entry.status = 'failed';
            entry.error = error.message;
            throw error;
        }
        return status(entry);
    }

    return { submit, list, decide };
}

function registerGoalWriteTool(server, grant, approvals) {
    if (!grant.tools.includes('write_goals') || !approvals) return;
    server.registerTool('write_goals', {
        description: 'Request creation or update of a goal. Changes require approval in Week Notes settings. Use status with requestId to check the outcome.',
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        inputSchema,
        outputSchema: z.object({ requestId: z.uuid(), status: z.string(), expiresAt: z.string(), result: z.record(z.string(), z.json()).optional() }),
    }, async input => {
        try {
            const result = approvals.submit(grant.context, grant.id, input);
            return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
        } catch (error) {
            return { isError: true, content: [{ type: 'text', text: error.message }] };
        }
    });
}

function registerOtherWriteTools(server, grant, approvals) {
    if (!approvals) return;
    for (const [kind, schema] of Object.entries(schemas)) {
        const name = `write_${kind}`;
        if (!grant.tools.includes(name)) continue;
        const detail = kind === 'notes' ? ' Supply a week, filename and complete Markdown; create markers remain text.'
            : kind === 'tasks' ? ' Use set_done with id and done to complete or reopen a task.'
                : ' Closed meeting-series occurrences cannot be changed.';
        server.registerTool(name, {
            description: `Request creation or update of ${kind}.${detail} Changes require approval in Week Notes. Related writes require their own permissions. Use status with requestId to check the outcome.`,
            annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
            inputSchema: schema,
            outputSchema: z.object({ requestId: z.uuid(), status: z.string(), expiresAt: z.string(), result: z.record(z.string(), z.json()).optional() }),
        }, async input => {
            try {
                const result = approvals.submit(grant.context, grant.id, input, kind);
                return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
            } catch (error) {
                return { isError: true, content: [{ type: 'text', text: error.message }] };
            }
        });
    }
}

module.exports = { CHECK_APPROVAL, createMcpApprovals, registerGoalWriteTool, registerOtherWriteTools };
