const { test, expect } = require('@playwright/test');
const { planMentionPeople, planPeopleTeams, planTaskClosures, planTaskNoteRefs } = require('../../lib/save-effects');

test('mention planning identifies only new people without changing saved data', () => {
    const people = [{ key: 'existing' }, { key: 'deleted', deleted: true }];
    const companies = [{ key: 'company' }, { key: 'former', deleted: true }];
    const teams = [{ key: 'team' }];
    const before = structuredClone({ people, companies, teams });
    const plan = planMentionPeople([
        '@Me @Existing @Deleted @Company @Team @New-person @new-person',
        ['@Former @New-person'],
    ], people, companies, teams);
    expect(plan).toEqual([{ key: 'new-person', name: 'New-person' }, { key: 'former', name: 'Former' }]);
    expect({ people, companies, teams }).toEqual(before);
});

test('note reference planning shows additions and removals without mutating tasks', () => {
    const noteRef = '2026-W51/note.md';
    const tasks = [
        { id: 'one', noteRefs: ['2026-W50/other.md'] },
        { id: 'two', noteRefs: [noteRef, '2026-W50/other.md'], deleted: true },
        { id: 'three', noteRefs: [noteRef] },
    ];
    const before = structuredClone(tasks);
    const plan = planTaskNoteRefs(noteRef, '{{?one}} {{!three}} {{new}}', tasks);
    expect(plan.changed).toBe(true);
    expect(plan.tasks).toEqual([
        { id: 'one', noteRefs: ['2026-W50/other.md', noteRef] },
        { id: 'two', noteRefs: ['2026-W50/other.md'], deleted: true },
        { id: 'three', noteRefs: [noteRef] },
    ]);
    expect(tasks).toEqual(before);
    expect(planTaskNoteRefs(noteRef, '{{?one}} {{!three}}', plan.tasks).changed).toBe(false);
});

test('note completion planning identifies each affected open task without changing it', () => {
    const tasks = [
        { id: 'one', text: 'First task', done: false },
        { id: 'two', text: 'Second task', done: false },
        { id: 'three', text: 'Already done', done: true },
    ];
    const before = structuredClone(tasks);
    const plan = planTaskClosures('{{!one}} {{!one}} ~~First task~~ ~~Second task~~ {{!three}}', tasks);
    expect(plan).toEqual({ byMarker: [0], byText: [1] });
    expect(tasks).toEqual(before);
});

test('team membership planning identifies changed people without mutating them', () => {
    const people = [
        { key: 'alice', teams: ['old'] },
        { key: 'bob', teams: ['current'] },
        { key: 'eve', teams: ['old'] },
    ];
    const before = structuredClone(people);
    const plan = planPeopleTeams(people, [
        { key: 'current', members: ['alice', 'bob'] },
    ]);
    expect(plan.changed).toBe(true);
    expect(plan.people).toEqual([
        { key: 'alice', teams: ['current'] },
        { key: 'bob', teams: ['current'] },
        { key: 'eve', teams: undefined },
    ]);
    expect(people).toEqual(before);
    expect(planPeopleTeams(plan.people, [{ key: 'current', members: ['alice', 'bob'] }]).changed).toBe(false);
});

test('team saves apply planned membership changes to people', async ({ request }) => {
    const people = await (await request.get('/api/people')).json();
    const person = people[0];
    expect(person).toBeTruthy();
    const created = await request.post('/api/teams', { data: { name: 'Save effects test', members: [person.key] } });
    expect(created.ok()).toBe(true);
    const team = await created.json();
    try {
        let current = (await (await request.get('/api/people')).json()).find(item => item.id === person.id);
        expect(current.teams).toContain(team.key);
        expect((await request.put(`/api/teams/${team.id}`, { data: { members: [] } })).ok()).toBe(true);
        current = (await (await request.get('/api/people')).json()).find(item => item.id === person.id);
        expect(current.teams || []).not.toContain(team.key);
    } finally {
        await request.delete(`/api/teams/${team.id}`);
    }
});

test('task creation, editing and note completion preserve deleted task records', async ({ request }) => {
    const make = async text => {
        const response = await request.post('/api/tasks', { data: { text, week: '2026-W51' } });
        expect(response.ok()).toBe(true);
        return (await response.json()).find(task => task.text === text).id;
    };
    const deletedId = await make('Tombstone regression task');
    await request.delete(`/api/tasks/${deletedId}`);
    const liveId = await make('Live regression task');
    await request.put(`/api/tasks/${liveId}`, { data: { text: 'Updated regression task' } });
    await request.put(`/api/tasks/${liveId}/toggle`, { data: {} });
    await request.put(`/api/tasks/${liveId}/toggle`, { data: {} });
    const response = await request.post('/api/save', {
        data: { folder: '2026-W51', file: 'tombstone-regression.md', content: `{{!${liveId}}}` },
    });
    expect(response.ok()).toBe(true);
    const all = await (await request.get('/api/tasks?all=1')).json();
    expect(all.find(task => task.id === deletedId)?.deleted).toBe(true);
    expect(all.find(task => task.id === liveId)?.done).toBe(true);
});
