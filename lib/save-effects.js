'use strict';

function extractMentions(text) {
    if (!text) return [];
    const matches = [...text.matchAll(/(?:^|[\s\n(\[])@([a-zA-ZæøåÆØÅ][a-zA-ZæøåÆØÅ0-9_-]*)/g)];
    return [...new Set(matches.map(m => m[1]))];
}

function planMentionPeople(texts, people, companies, teams) {
    const known = new Set(people.map(person => person.key));
    const companyKeys = new Set(companies.filter(company => !company.deleted).map(company => company.key));
    const teamKeys = new Set(teams.map(team => team.key));
    const missing = [];
    for (const text of texts.flat()) {
        for (const name of extractMentions(text)) {
            const key = name.toLowerCase();
            if (key === 'me' || known.has(key) || companyKeys.has(key) || teamKeys.has(key)) continue;
            known.add(key);
            missing.push({ key, name });
        }
    }
    return missing;
}

function extractTaskRefs(content) {
    const ids = new Set();
    if (typeof content === 'string') {
        for (const match of content.matchAll(/\{\{[!?]\s*([^{}\s]+)\s*\}\}/g)) ids.add(match[1]);
    }
    return ids;
}

function planTaskClosures(content, tasks) {
    const byMarker = [];
    const byText = [];
    const selected = new Set();
    for (const match of content.matchAll(/\{\{!\s*([^{}\s]+)\s*\}\}/g)) {
        const index = tasks.findIndex(task => task.id === match[1]);
        if (index >= 0 && !tasks[index].done && !selected.has(index)) {
            selected.add(index);
            byMarker.push(index);
        }
    }
    tasks.forEach((task, index) => {
        if (!task.done && task.text && !selected.has(index) && content.includes(`~~${task.text}~~`)) {
            byText.push(index);
        }
    });
    return { byMarker, byText };
}

function planPeopleTeams(people, liveTeams) {
    let changed = false;
    const next = people.map(person => {
        const memberOf = liveTeams.filter(team => team.members.includes(person.key)).map(team => team.key);
        const current = person.teams || [];
        if (JSON.stringify([...current].sort()) === JSON.stringify([...memberOf].sort())) return person;
        changed = true;
        return { ...person, teams: memberOf.length ? memberOf : undefined };
    });
    return { people: next, changed };
}

function planTaskNoteRefs(noteRef, content, tasks) {
    if (!noteRef) return { tasks, changed: false };
    const ids = extractTaskRefs(content);
    let changed = false;
    const next = tasks.map(task => {
        if (!task || !task.id) return task;
        const refs = Array.isArray(task.noteRefs) ? task.noteRefs : [];
        const has = refs.includes(noteRef);
        const should = ids.has(task.id);
        if (has === should) return task;
        changed = true;
        return { ...task, noteRefs: should ? [...refs, noteRef] : refs.filter(ref => ref !== noteRef) };
    });
    return { tasks: next, changed };
}

module.exports = { extractMentions, extractTaskRefs, planMentionPeople, planPeopleTeams, planTaskClosures, planTaskNoteRefs };
