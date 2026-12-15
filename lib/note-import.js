'use strict';
const fs = require('fs');
const path = require('path');
const { marked } = require('marked');
const { dateToIsoWeek, isoWeekMonday } = require('./dates');
const { HttpError } = require('./http');
const { writeFileAtomic } = require('./collection-store');
const { isSafeUrl } = require('../domains/_shared/wn-safe-urls.js');

function importNotes(root, body, safeName) {
    const { week, files } = body || {};
    const monday = typeof week === 'string' && /^\d{4}-W\d{2}$/.test(week) && isoWeekMonday(week);
    if (!monday || dateToIsoWeek(monday) !== week) throw new HttpError(400, 'Velg en gyldig uke.');
    if (!Array.isArray(files) || files.length < 1 || files.length > 20) {
        throw new HttpError(400, 'Velg mellom 1 og 20 Markdown-filer.');
    }

    const notes = files.map(entry => {
        const { name, content } = entry || {};
        if (typeof name !== 'string' || name.length > 255 || !/^.+\.md$/i.test(name) || /[/\\\p{Cc}]/u.test(name)) {
            throw new HttpError(400, 'Velg filer med filendelsen .md.');
        }
        if (typeof content !== 'string' || content.includes('\0')) {
            throw new HttpError(400, `«${name}» må være en Markdown-fil i UTF-8.`);
        }
        // Notes also go through the editor preview and Reveal's slide splitter.
        // Reject literal HTML at import instead of relying on one renderer.
        if (/<(?:[!?]|\/[a-z]|(?!https?:\/\/)[a-z][a-z0-9:-]*(?=[\t\n\f\r />]))/i.test(content)) {
            throw new HttpError(400, `«${name}» inneholder HTML-kode. Fjern HTML-koden og prøv igjen.`);
        }
        const slides = content.split(/^(?:---|--|Note:)$/m);
        for (const section of slides.length > 1 ? [content, ...slides] : slides) {
            marked.walkTokens(marked.lexer(section, marked.defaults), token => {
                if ((token.type === 'link' || token.type === 'image') && !isSafeUrl(token.href)) {
                    throw new HttpError(400, `«${name}» inneholder en lenke med en protokoll som ikke støttes.`);
                }
            });
        }
        return { base: safeName(name.slice(0, -3)) || 'notat', content };
    });

    const dir = path.join(root, week);
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.lstatSync(dir).isDirectory()) throw new HttpError(409, 'Kan ikke importere til denne ukemappen.');
    const used = new Set(fs.readdirSync(dir).map(name => name.toLowerCase()));
    used.add('summarize.md');
    const created = [];
    try {
        for (const { base, content } of notes) {
            let file = `${base}.md`;
            let n = 2;
            while (used.has(file)) file = `${base}-${n++}.md`;
            writeFileAtomic(path.join(dir, file), content, { exclusive: true });
            used.add(file);
            created.push(file);
        }
    } catch (error) {
        for (const file of created) {
            try { fs.unlinkSync(path.join(dir, file)); }
            catch (cleanupError) { console.error('Note import cleanup failed', cleanupError); }
        }
        throw error;
    }
    return created.map(file => ({ week, file }));
}

module.exports = { importNotes };
