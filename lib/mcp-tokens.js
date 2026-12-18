'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const { z } = require('zod/v4');
const { writeFileAtomic } = require('./collection-store');
const { COLLECTION_TOOLS } = require('./mcp-collections');

const CONTEXT_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const TOKEN = /^wnmcp\.([a-z0-9][a-z0-9_-]{0,47})\.([0-9a-f-]{36})\.[A-Za-z0-9_-]{43}$/;
const MAX_TOKENS = 20;
const digest = value => createHash('sha256').update(value).digest('hex');
const tokenPath = root => path.join(root, '.git', 'week-notes-mcp-tokens.json');
const TOOL_NAMES = ['search_notes', 'read_note', ...Object.keys(COLLECTION_TOOLS),
    'write_goals', 'write_notes', 'write_tasks', 'write_meetings', 'write_people'];
const tokenInput = z.strictObject({
    name: z.string().trim().min(1).max(80),
    tools: z.array(z.enum(TOOL_NAMES)).min(1).max(TOOL_NAMES.length)
        .refine(tools => new Set(tools).size === tools.length, 'Select each tool at most once'),
});
const recordId = z.uuid();
const recordsSchema = z.array(tokenInput.extend({
    id: recordId,
    hash: z.string().regex(/^[a-f0-9]{64}$/),
})).max(MAX_TOKENS);

function load(root) {
    try {
        return recordsSchema.parse(JSON.parse(fs.readFileSync(tokenPath(root), 'utf8')));
    } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        return [];
    }
}

function save(root, records) {
    writeFileAtomic(tokenPath(root), JSON.stringify(records));
}

function publicRecord({ id, name, tools }) {
    return { id, name, tools };
}

function listTokens(root) {
    return load(root).map(publicRecord);
}

function generateToken(root, context, options) {
    const records = load(root);
    if (records.length >= MAX_TOKENS) return null;
    const id = randomUUID();
    const token = `wnmcp.${context}.${id}.${randomBytes(32).toString('base64url')}`;
    const record = { id, ...options, hash: digest(token) };
    save(root, [...records, record]);
    return { ...publicRecord(record), token };
}

function updateToken(root, id, options) {
    const records = load(root);
    const index = records.findIndex(record => record.id === id);
    if (index === -1) return null;
    records[index] = { ...records[index], ...options };
    save(root, records);
    return publicRecord(records[index]);
}

function revokeToken(root, id) {
    const records = load(root);
    const remaining = records.filter(record => record.id !== id);
    if (records.length === remaining.length) return false;
    save(root, remaining);
    return true;
}

function authenticateToken(token, core) {
    const match = TOKEN.exec(token);
    if (!match || !core.listContexts().includes(match[1])) return null;
    const [, context, id] = match;
    const root = core.dataDir(context);
    const record = load(root).find(record => record.id === id);
    if (!record || !timingSafeEqual(Buffer.from(record.hash, 'hex'), Buffer.from(digest(token), 'hex'))) return null;
    return { root, context, id, tools: record.tools };
}

module.exports = { CONTEXT_ID, MAX_TOKENS, tokenInput, recordId, listTokens, generateToken,
    updateToken, revokeToken, authenticateToken };
