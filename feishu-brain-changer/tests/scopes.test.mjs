import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { makeClient, makeTransport, parseCommand } from '../scripts/client.mjs';

test('directory grants are user-only and Base read access is configured for both identities', async () => {
    const file = new URL('../references/feishu-app-scopes.json', import.meta.url);
    const { scopes: { user, tenant } } = JSON.parse(await readFile(file, 'utf8'));
    for (const list of [user, tenant]) {
        assert.equal(new Set(list).size, list.length);
        assert.ok(list.includes('bitable:app:readonly'));
    }
    for (const key of ['contact:department.base:readonly', 'contact:user.department:readonly',
        'contact:user.employee_number:read', 'contact:user.phone:readonly']) {
        assert.ok(user.includes(key));
        assert.ok(!tenant.includes(key));
    }
    assert.ok(!user.includes('im:message:send_as_bot'));
});

test('directory and Base queries use one authenticated read without an edit or approval request', async () => {
    const calls = [];
    const accessToken = 'T'.repeat(43);
    const run = makeClient({
        store: { load: async () => ({ kind: 'connected', accessToken, expiresAt: Date.now() + 60_000 }) },
        wire: makeTransport({ fetcher: async (url, request) => {
            calls.push({ url, auth: request.headers.Authorization, body: JSON.parse(request.body) });
            return Response.json({ items: [] });
        } }),
    });
    for (const [operation, parameters] of [
        ['contact.me', { fields: ['employeeNumber'] }], ['contact.departments', { departmentId: '0' }],
        ['contact.members', { departmentId: 'od-mock', fields: ['departmentIds', 'phone'] }], ['base.tables', { appToken: 'example' }],
    ]) {
        const command = parseCommand(['read', operation, '--stdin']);
        assert.deepEqual(await run({ ...command, parameters }), { status: 'ok', data: { items: [] } });
        assert.deepEqual(calls.splice(0), [{
            url: 'https://www.hongtun-tech.com/api/doubao/read',
            auth: 'Bearer ' + accessToken, body: { operation, parameters },
        }]);
    }
});
