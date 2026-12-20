import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { fail, makeClient, makeTransport, parseCommand } from '../scripts/client.mjs';
import { identifyHost, skillHost, listenForCallback } from '../scripts/windows.mjs';

const origin = 'https://www.hongtun-tech.com';
const pairingCode = 'ABCD2345';
const verificationUri = origin + '/doubao/connect?code=' + pairingCode;
const employeeEntry = origin + '/employee/';
const employeeUri = employeeEntry + '?skill_connect=' + pairingCode;
const deviceCode = 'D'.repeat(43);
const callbackCode = 'C'.repeat(43);
const accessToken = 'T'.repeat(43);
const loopbackPort = 51001;
const requestId = 'a0000000-0000-4000-8000-000000000001';
const appToken = 'n0tARealBaseToken';
const baseName = '虚构项目记录';
const createPath = origin + '/api/doubao/base/create';
const renewPath = origin + '/api/doubao/renew';
const renewalToken = 'F'.repeat(43);
const renewalSubject = 'S'.repeat(43);
const nextAccessToken = 'U'.repeat(43);
const nextRenewalToken = 'G'.repeat(43);

function activeConnection() {
    return { kind: 'connected', accessToken, expiresAt: 70_000 };
}

function renewableConnection(expiresAt = 40_000) {
    return { ...activeConnection(), expiresAt, renewalToken, renewalSubject, renewalExpiresAt: 100_000 };
}

function renewed(override = {}) {
    return {
        status: 'connected', accessToken: nextAccessToken, expiresIn: 120, renewalToken: nextRenewalToken,
        renewalSubject, renewalExpiresIn: 1000, ...override,
    };
}

function testClient({ fetcher, open, listen, initialState = null } = {}) {
    let state = initialState;
    let now = 10_000;
    return {
        run: makeClient({
            now: () => now,
            open: open || (() => true),
            listen: listen || (async () => ({ port: loopbackPort, wait: async () => ({ code: callbackCode }), close: async () => {} })),
            wire: makeTransport({ fetcher }),
            store: {
                load: async () => state,
                save: async value => { state = structuredClone(value); },
                clear: async () => { state = null; },
            },
        }),
        tick: seconds => { now += seconds * 1000; },
        state: () => state,
    };
}

function reply(data, status = 200, headers) {
    return Response.json(data, { status, headers });
}

const start = {
    deviceCode, userCode: pairingCode, verificationUri, expiresIn: 600, interval: 5,
};

function legacyPending() {
    return {
        kind: 'pending', deviceCode, userCode: pairingCode, expiresAt: 610_000, interval: 5, nextPollAt: 15_000,
    };
}

test('opens the fresh authorization page, redeems the localhost proof, and returns no credentials', async () => {
    const opened = [];
    const calls = [];
    let callbackState;
    let closed = false;
    const workerReplies = [
        { ...start, employeeUri },
        { status: 'connected', accessToken, expiresIn: 3600 },
        { status: 'connected', identity: { name: '本人员工\n', openId: 'fake-internal-id' },
            categories: ['tasks', 'docs', 'base', 'fake token with spaces'] },
        { entries: [{ title: '虚构日程' }] },
    ];
    const client = testClient({
        open: page => opened.push(page),
        listen: async state => {
            callbackState = state;
            return {
                port: loopbackPort,
                wait: async () => {
                    assert.deepEqual(opened, [employeeUri]);
                    assert.equal(client.state(), null);
                    return { code: callbackCode };
                },
                close: async () => { closed = true; },
            };
        },
        fetcher: async (url, request) => {
            assert.equal(request.redirect, 'error');
            assert.equal(request.credentials, 'omit');
            assert.equal(request.headers['X-Hongtun-Skill-Host'], url.endsWith('/pair/start') ? skillHost : undefined);
            calls.push({
                url, method: request.method, body: request.body && JSON.parse(request.body),
                auth: request.headers.Authorization,
            });
            assert.ok(workerReplies.length > 0);
            return reply(workerReplies.shift());
        },
    });
    const first = await client.run({ action: 'first-use' });
    assert.deepEqual(first, {
        status: 'connected', accountName: '本人员工', message: '已连接｜本人员工',
        categories: ['tasks', 'docs', 'base'], canCreateBase: false,
    });
    assert.ok(closed);
    assert.deepEqual(opened, [employeeUri]);
    assert.match(callbackState, /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(await client.run({
        action: 'read', operation: 'calendar.events', parameters: { calendarId: 'test-calendar' },
    }), { status: 'ok', data: { entries: [{ title: '虚构日程' }] } });
    assert.deepEqual(calls, [
        { url: origin + '/api/doubao/pair/start', method: 'POST', body: { loopbackPort, callbackState }, auth: undefined },
        { url: origin + '/api/doubao/pair/token', method: 'POST', body: { deviceCode, callbackCode }, auth: undefined },
        { url: origin + '/api/doubao/status', method: 'GET', body: undefined, auth: 'Bearer ' + accessToken },
        {
            url: origin + '/api/doubao/read', method: 'POST', auth: 'Bearer ' + accessToken,
            body: { operation: 'calendar.events', parameters: { calendarId: 'test-calendar' } },
        },
    ]);
});

test('closes the listener when the browser cannot be opened', async () => {
    let closed = false;
    const client = testClient({
        fetcher: async () => reply(start),
        open() { throw Error('browser unavailable'); },
        listen: async () => ({
            port: loopbackPort,
            wait: async () => assert.fail('should not wait when the browser cannot open'),
            close: async () => { closed = true; },
        }),
    });
    const response = await client.run({ action: 'first-use' });
    assert.equal(response.status, 'browser_unavailable');
    assert.equal(response.verificationUri, undefined);
    assert.ok(closed);
});

test('first-use reuses a verified connection and opens only the employee entry', async () => {
    const opened = [];
    let checks = 0;
    const client = testClient({ initialState: activeConnection(), open: url => opened.push(url),
        listen: () => assert.fail('a valid connection must not start another login'),
        fetcher: async url => {
            assert.equal(url, origin + '/api/doubao/status');
            checks++;
            return reply({ status: 'connected', identity: { name: '本人' } });
        },
    });
    assert.equal((await client.run({ action: 'first-use' })).status, 'connected');
    assert.deepEqual(opened, [employeeEntry]);
    await client.run({ action: 'check-connection' });
    assert.equal(checks, 2);
    assert.deepEqual(opened, [employeeEntry]);
});

test('an employee-page opening failure does not discard a valid connection', async () => {
    const client = testClient({ initialState: activeConnection(), open: () => false,
        fetcher: async () => reply({ status: 'connected', identity: { name: '本人' } }),
    });
    const result = await client.run({ action: 'first-use' });
    assert.equal(result.status, 'connected');
    assert.equal(result.employeePageOpened, false);
    assert.deepEqual(client.state(), activeConnection());
});

test('ensure-connection validates an active connection without opening any page', async () => {
    const client = testClient({ initialState: activeConnection(),
        open: () => assert.fail('a valid connection must not reopen a page'),
        listen: () => assert.fail('a valid connection must not create another callback'),
        fetcher: async url => {
            assert.equal(url, origin + '/api/doubao/status');
            return reply({ status: 'connected', identity: { name: '本人' } });
        },
    });
    const result = await client.run({ action: 'ensure-connection' });
    assert.equal(result.status, 'connected');
    assert.equal(result.accountName, '本人');
    assert.deepEqual(client.state(), activeConnection());
});

test('missing, locally expired and legacy pending connections each open exactly one authorization page', async () => {
    for (const initialState of [null, { ...activeConnection(), expiresAt: 5_000 }, legacyPending()]) {
        const calls = [];
        const opened = [];
        const client = testClient({ initialState, open: url => opened.push(url),
            fetcher: async url => {
                calls.push(url);
                if (url.endsWith('/pair/start')) return reply({ ...start, employeeUri });
                if (url.endsWith('/pair/token')) return reply({ status: 'connected', accessToken, expiresIn: 3600 });
                assert.equal(url, origin + '/api/doubao/status');
                return reply({ status: 'connected', identity: { name: '本人' } });
            },
        });
        assert.equal((await client.run({ action: 'ensure-connection' })).status, 'connected');
        assert.deepEqual(opened, [employeeUri]);
        assert.deepEqual(calls, [origin + '/api/doubao/pair/start', origin + '/api/doubao/pair/token', origin + '/api/doubao/status']);
    }
});

test('a server-confirmed expired connection reconnects once instead of stopping at a text instruction', async () => {
    for (const action of ['first-use', 'ensure-connection']) {
        const opened = [];
        const calls = [];
        const client = testClient({ initialState: activeConnection(), open: url => opened.push(url),
            fetcher: async url => {
                calls.push(url);
                if (calls.length === 1) {
                    assert.equal(url, origin + '/api/doubao/status');
                    return reply({}, 401);
                }
                if (url.endsWith('/pair/start')) return reply({ ...start, employeeUri });
                if (url.endsWith('/pair/token')) return reply({ status: 'connected', accessToken: nextAccessToken, expiresIn: 3600 });
                assert.equal(url, origin + '/api/doubao/status');
                return reply({ status: 'connected', identity: { name: '本人' } });
            },
        });
        assert.equal((await client.run({ action })).status, 'connected');
        assert.deepEqual(opened, [employeeUri]);
        assert.equal(client.state().accessToken, nextAccessToken);
        assert.equal(calls.length, 4);
    }
});

test('uncertain renewal opens a fresh authorization but never replays the old refresh or a write', async () => {
    for (const alreadyUnconfirmed of [true, false]) {
        const opened = [];
        const calls = [];
        const client = testClient({ initialState: { ...renewableConnection(5_000),
            ...(alreadyUnconfirmed ? { renewalUnconfirmed: true } : {}) },
            open: url => opened.push(url),
            fetcher: async url => {
                calls.push(url);
                if (url === renewPath) return reply({}, 503);
                if (url.endsWith('/pair/start')) return reply({ ...start, employeeUri });
                if (url.endsWith('/pair/token')) return reply(renewed());
                assert.equal(url, origin + '/api/doubao/status');
                return reply({ status: 'connected', identity: { name: '本人' } });
            },
        });
        assert.equal((await client.run({ action: 'ensure-connection' })).status, 'connected');
        assert.deepEqual(opened, [employeeUri]);
        assert.equal(calls.filter(url => url === renewPath).length, alreadyUnconfirmed ? 0 : 1);
        assert.equal(calls.some(url => url.includes('/edit/') || url === createPath), false);
        assert.equal(client.state().renewalUnconfirmed, undefined);
    }
});

test('explicit reconnect requests consent once and preserves a valid old connection when declined', async () => {
    for (const outcome of [{ denied: true }, null]) {
        const opened = [];
        let starts = 0;
        const client = testClient({ initialState: activeConnection(), open: url => opened.push(url),
            listen: async () => ({ port: loopbackPort, wait: async () => outcome, close: async () => {} }),
            fetcher: async url => {
                assert.equal(url, origin + '/api/doubao/pair/start');
                starts++;
                return reply({ ...start, employeeUri });
            },
        });
        assert.equal((await client.run({ action: 'reconnect' })).status, outcome ? 'denied' : 'callback_timeout');
        assert.equal(starts, 1);
        assert.deepEqual(opened, [employeeUri]);
        assert.deepEqual(client.state(), activeConnection());
    }
});

test('a denied or expired replacement exchange preserves old credentials and never completes browser sign-in', async () => {
    for (const status of ['denied', 'expired']) {
        for (const initialState of [activeConnection(), { ...renewableConnection(5_000), renewalUnconfirmed: true }]) {
            const calls = [];
            let completed = false;
            let closed = false;
            const client = testClient({ initialState,
                listen: async () => ({ port: loopbackPort, wait: async () => ({ code: callbackCode }),
                    complete: () => { completed = true; }, close: async () => { closed = true; } }),
                fetcher: async url => {
                    calls.push(url);
                    if (url.endsWith('/pair/start')) return reply({ ...start, employeeUri });
                    assert.equal(url, origin + '/api/doubao/pair/token');
                    return reply({ status });
                },
            });
            const action = initialState.renewalUnconfirmed ? 'ensure-connection' : 'reconnect';
            assert.equal((await client.run({ action })).status, status);
            assert.deepEqual(client.state(), initialState);
            assert.equal(completed, false);
            assert.equal(closed, true);
            assert.deepEqual(calls, [origin + '/api/doubao/pair/start', origin + '/api/doubao/pair/token']);
        }
    }
});

test('legacy polling still clears its own denied or expired pending state', async () => {
    for (const status of ['denied', 'expired']) {
        const client = testClient({ initialState: legacyPending(), fetcher: async url => {
            assert.equal(url, origin + '/api/doubao/pair/token');
            return reply({ status });
        } });
        client.tick(5);
        assert.equal((await client.run({ action: 'check-connection' })).status, status);
        assert.equal(client.state(), null);
    }
});

test('restricted network preserves an existing Codex connection without launching OAuth', async () => {
    for (const code of ['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EACCES', 'EPERM']) {
        const client = testClient({
            initialState: activeConnection(),
            open: () => assert.fail('unexpected OAuth'),
            fetcher: async () => { throw new TypeError('fetch failed', { cause: { code, syscall: 'connect' } }); },
        });
        await assert.rejects(client.run({ action: 'ensure-connection' }), { status: 'network_unreachable' });
        assert.deepEqual(client.state(), activeConnection());
    }
});

test('DNS failure before renewal keeps the session usable on the next explicit connection', async () => {
    const initialState = renewableConnection(5_000);
    const calls = [];
    const client = testClient({
        initialState,
        open: () => assert.fail('unexpected OAuth'),
        fetcher: async url => {
            calls.push(url);
            if (calls.length === 1) throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
            if (url === renewPath) return reply(renewed());
            return reply({ status: 'connected', identity: { name: '虚构员工' } });
        },
    });
    await assert.rejects(client.run({ action: 'ensure-connection' }), { status: 'network_unreachable' });
    assert.deepEqual(client.state(), initialState);
    assert.deepEqual(calls, [renewPath]);
    assert.equal((await client.run({ action: 'ensure-connection' })).status, 'connected');
    assert.deepEqual(calls, [renewPath, renewPath, origin + '/api/doubao/status']);
});

test('network, rate and permission failures do not masquerade as an expired connection', async () => {
    for (const status of [403, 429, 503]) {
        let calls = 0;
        const client = testClient({ initialState: activeConnection(),
            open: () => assert.fail('this failure must not open another consent page'),
            fetcher: async url => {
                calls++;
                assert.equal(url, origin + '/api/doubao/status');
                return reply({}, status);
            },
        });
        await assert.rejects(client.run({ action: 'ensure-connection' }), {
            status: status === 403 ? 'permission_denied' : status === 429 ? 'rate_limited' : 'unavailable',
        });
        assert.equal(calls, 1);
        assert.deepEqual(client.state(), activeConnection());
    }
});

test('a failed replacement verification preserves the old connection and revokes only the new proof', async () => {
    const opened = [];
    let disconnected = 0;
    const client = testClient({ initialState: activeConnection(), open: url => opened.push(url),
        fetcher: async (url, init) => {
            if (url.endsWith('/pair/start')) return reply({ ...start, employeeUri });
            if (url.endsWith('/pair/token')) return reply({ status: 'connected', accessToken: nextAccessToken, expiresIn: 3600 });
            assert.equal(init.headers.Authorization, 'Bearer ' + nextAccessToken);
            if (url.endsWith('/status')) return reply({}, 503);
            assert.equal(url, origin + '/api/doubao/disconnect');
            disconnected++;
            return new Response(null, { status: 204 });
        },
    });
    await assert.rejects(client.run({ action: 'reconnect' }), { status: 'unavailable' });
    assert.equal(disconnected, 1);
    assert.deepEqual(client.state(), activeConnection());
    assert.deepEqual(opened, [employeeUri]);
});

test('restoring authorization after a rejected write does not replay the write or lose its receipt', async () => {
    let writes = 0;
    const client = testClient({ initialState: activeConnection(),
        fetcher: async url => {
            if (url === createPath) { writes++; return reply({}, 401); }
            if (url.endsWith('/pair/start')) return reply({ ...start, employeeUri });
            if (url.endsWith('/pair/token')) return reply({ status: 'connected', accessToken: nextAccessToken, expiresIn: 3600 });
            assert.equal(url, origin + '/api/doubao/status');
            return reply({ status: 'connected', identity: { name: '本人' } });
        },
    });
    const rejected = await client.run({ action: 'create-base', parameters: { name: baseName, requestId } });
    assert.equal(rejected.status, 'session_expired');
    assert.equal(rejected.requestId, requestId);
    assert.equal((await client.run({ action: 'ensure-connection' })).status, 'connected');
    assert.equal(writes, 1);
});

test('verification and encrypted-save failures never complete the browser as connected', async () => {
    for (const failsToSave of [true, false]) {
        let completed = false;
        let closed = false;
        let revoked = false;
        const run = makeClient({
            store: { load: async () => null, save: async () => {
                if (failsToSave) fail('private_state_save_failed');
            } },
            now: () => 10_000,
            open: () => true,
            listen: async () => ({ port: loopbackPort, wait: async () => ({ code: callbackCode }),
                complete: () => { completed = true; }, close: async () => { closed = true; } }),
            wire: { start: async () => start, token: async () => ({ status: 'connected', accessToken, expiresIn: 3600 }),
                disconnect: async () => { revoked = true; }, status: async () => {
                    if (!failsToSave) fail('unavailable');
                    return { status: 'connected', identity: { name: '本人' } };
                } },
        });
        await assert.rejects(run({ action: 'first-use' }), {
            status: failsToSave ? 'private_state_save_failed' : 'unavailable',
        });
        assert.equal(completed, false);
        assert.equal(closed, true);
        assert.equal(revoked, true);
    }
});

test('rejects unexpected links, mismatching codes, and non-string credentials before opening', async () => {
    for (const value of [
        { ...start, verificationUri: 'https://example.invalid/doubao/connect?code=' + pairingCode },
        { ...start, verificationUri: origin + '/doubao/connect?code=ABCD2346' },
        { ...start, verificationUri: origin + '/doubao?code=' + pairingCode },
        { ...start, verificationUri: verificationUri + '&next=elsewhere' },
        { ...start, deviceCode: [deviceCode] },
        { ...start, employeeUri: employeeUri + '&next=https://example.invalid/' },
        { ...start, employeeUri: employeeEntry + '?skill_connect=ABCD2346' },
        { ...start, employeeUri: origin + '/codex' },
    ]) {
        const client = testClient({
            fetcher: async () => reply(value),
            open: () => assert.fail('unverified URL was opened'),
        });
        await assert.rejects(client.run({ action: 'first-use' }), { status: 'invalid_reply' });
        assert.equal(client.state(), null);
    }
});

test('legacy pending state can be checked without re-opening or automatically retrying a denied flow', async () => {
    let calls = 0;
    const workerReplies = [
        reply({ error: 'internal detail fake' }, 429, { 'Retry-After': '10' }),
        reply({ status: 'denied' }),
    ];
    const client = testClient({
        initialState: legacyPending(),
        fetcher: async (url, request) => {
            assert.equal(url, origin + '/api/doubao/pair/token');
            assert.deepEqual(JSON.parse(request.body), { deviceCode });
            calls += 1;
            return workerReplies.shift();
        },
    });
    client.tick(5);
    await assert.rejects(client.run({ action: 'check-connection' }), { status: 'rate_limited', retryAfter: 10 });
    client.tick(5);
    assert.equal((await client.run({ action: 'check-connection' })).status, 'pending');
    assert.equal(calls, 1);
    client.tick(5);
    assert.equal((await client.run({ action: 'check-connection' })).status, 'denied');
    assert.equal(client.state(), null);
    assert.equal((await client.run({ action: 'check-connection' })).status, 'not_connected');
    assert.equal(calls, 2);
});

test('revocation clears stale credentials and status never falls back to a previous name', async () => {
    const workerReplies = [
        reply(start),
        reply({ status: 'connected', accessToken, expiresIn: 3600 }),
        reply({ status: 'connected', identity: { name: '虚构姓名' } }),
        reply({ error: 'fake revocation detail' }, 401),
    ];
    const client = testClient({ fetcher: async () => workerReplies.shift() });
    assert.equal((await client.run({ action: 'first-use' })).accountName, '虚构姓名');
    const after = await client.run({ action: 'check-connection' });
    assert.equal(after.status, 'session_expired');
    assert.equal(after.accountName, undefined);
    assert.equal(client.state(), null);
});

test('disconnect retries preserve local state until the worker confirms deletion', async () => {
    const workerReplies = [
        reply(start),
        reply({ status: 'connected', accessToken, expiresIn: 3600 }),
        reply({ status: 'connected', identity: { name: '虚构姓名' } }),
        reply({ error: 'fake network error' }, 503),
        new Response(null, { status: 204 }),
    ];
    let last;
    const client = testClient({ fetcher: async (...args) => { last = args; return workerReplies.shift(); } });
    await client.run({ action: 'first-use' });
    await assert.rejects(client.run({ action: 'disconnect' }), { status: 'unavailable' });
    assert.equal(client.state().kind, 'connected');
    assert.equal((await client.run({ action: 'disconnect' })).status, 'disconnected');
    assert.equal(last[0], origin + '/api/doubao/disconnect');
    assert.equal(last[1].headers.Authorization, 'Bearer ' + accessToken);
    assert.equal(client.state(), null);
});

test('an expired pairing is not polled or automatically replaced', async () => {
    let starts = 0;
    const client = testClient({
        initialState: legacyPending(),
        fetcher: async () => { starts += 1; return reply(start); },
    });
    client.tick(600);
    assert.equal((await client.run({ action: 'check-connection' })).status, 'expired');
    assert.equal(client.state(), null);
    assert.equal(starts, 0);
});

test('direct mode reports decline or timeout without polling or saving a pending credential', async () => {
    for (const answer of [{ denied: true }, null]) {
        let attempts = 0;
        let closed = false;
        const client = testClient({
            initialState: legacyPending(),
            listen: async () => ({
                port: loopbackPort,
                wait: async () => answer,
                close: async () => { closed = true; },
            }),
            fetcher: async () => {
                attempts += 1;
                return reply(start);
            },
        });
        const result = await client.run({ action: 'first-use' });
        assert.equal(result.status, answer ? 'denied' : 'callback_timeout');
        assert.equal(client.state(), null);
        assert.equal(attempts, 1);
        assert.ok(closed);
    }
});

test('loopback callback only accepts the current state and consumes one browser response', async () => {
    const state = 'S'.repeat(43);
    const callback = await listenForCallback(state, 5_000);
    assert.ok(callback, 'Cannot bind a loopback listener');
    const local = 'http://127.0.0.1:' + callback.port;
    try {
        const wrong = await fetch(local + '/callback?code=' + callbackCode + '&state=wrong');
        assert.equal(wrong.status, 400);
        const response = fetch(local + '/callback?code=' + callbackCode + '&state=' + state);
        assert.deepEqual(await callback.wait(), { code: callbackCode });
        callback.complete({ connected: true });
        const valid = await response;
        assert.equal(valid.status, 200);
        assert.equal(valid.headers.get('Cache-Control'), 'no-store');
        const publicPage = await valid.text();
        const navigations = [];
        const historyCalls = [];
        const script = /<script>([\s\S]*?)<\/script>/.exec(publicPage)[1];
        vm.runInNewContext(script, {
            history: { replaceState: (...args) => historyCalls.push(args) },
            location: { replace: url => navigations.push(url) },
        });
        assert.deepEqual(navigations, [employeeEntry]);
        assert.deepEqual(historyCalls, [[null, '', '/callback']]);
        assert.equal(publicPage.includes('/codex'), false);
        assert.match(publicPage, /飞书验证已通过/);
        assert.equal(publicPage.includes(callbackCode), false);
        assert.equal(publicPage.includes(state), false);
        assert.deepEqual(await callback.wait(), { code: callbackCode });
        const replay = await fetch(local + '/callback?code=' + callbackCode + '&state=' + state);
        assert.equal(replay.status, 400);
    } finally {
        await callback.close();
    }
});

test('an unreadable local credential can be cleared without claiming remote revocation', async () => {
    let cleared = false;
    const run = makeClient({
        store: {
            load: async () => { fail('private_state_unavailable'); },
            clear: async () => { cleared = true; },
        },
        wire: { disconnect: () => assert.fail('unreadable credential must not be sent') },
    });
    assert.equal((await run({ action: 'disconnect' })).status, 'local_state_cleared');
    assert.equal(cleared, true);
});

test('shows Base creation only when the cloud confirms the connection has that permission', async () => {
    for (const canCreateBase of [false, true, 'true']) {
        const client = testClient({
            initialState: activeConnection(),
            fetcher: async () => reply({ status: 'connected', identity: { name: '虚构员工' }, canCreateBase }),
        });
        assert.equal((await client.run({ action: 'check-connection' })).canCreateBase, canCreateBase === true);
    }
});

test('creates only the explicitly named Base with a stable request ID and projects its verified link', async () => {
    const fixtureUrl = 'https://fixture.feishu.cn/base/' + appToken;
    let calls = 0;
    const client = testClient({
        initialState: activeConnection(),
        fetcher: async (url, options) => {
            calls += 1;
            assert.equal(url, createPath);
            assert.equal(options.method, 'POST');
            assert.equal(options.headers.Authorization, 'Bearer ' + accessToken);
            assert.equal(options.redirect, 'error');
            assert.deepEqual(JSON.parse(options.body), { name: baseName, requestId });
            return reply({ status: 'succeeded', requestId, appToken, url: fixtureUrl + '?from=fixture',
                extra: 'upstream detail not projected' });
        },
    });
    assert.deepEqual(await client.run({ action: 'create-base',
        parameters: { name: ' ' + baseName + ' ', requestId: requestId.toUpperCase() } }), {
        status: 'creation_succeeded', message: '已在本人飞书空间新建多维表格。',
        name: baseName, appToken, requestId, url: fixtureUrl,
    });
    assert.equal(calls, 1);
});

test('validates Base creation parameters before a network request and rejects creation by a pending session', async () => {
    const client = testClient({
        initialState: legacyPending(),
        fetcher: async () => assert.fail('invalid or not connected request reached the network'),
    });
    for (const parameters of [
        { name: '', requestId },
        { name: 'x'.repeat(121), requestId },
        { name: 'a\nb', requestId },
        { name: baseName, requestId: 'not-a-uuid' },
        { name: baseName, requestId, folderToken: 'old-folder' },
    ]) {
        await assert.rejects(client.run({ action: 'create-base', parameters }), { status: 'invalid_parameters' });
    }
    const result = await client.run({ action: 'create-base', parameters: { name: baseName, requestId } });
    assert.equal(result.status, 'pending');
    assert.equal(result.requestId, requestId);
});

test('ambiguous Base creation stays unconfirmed and retains the receipt without automatic retry', async () => {
    for (const fetchAnswer of [
        () => { throw new Error('simulated transport loss'); },
        () => reply({ status: 'unknown', requestId, message: 'untrusted upstream error' }),
        () => reply({ status: 'succeeded', requestId: 'different-request', appToken }),
        () => reply({ status: 'succeeded', requestId }),
        () => reply({ error: 'request may have been sent' }, 502),
    ]) {
        let calls = 0;
        const client = testClient({
            initialState: activeConnection(),
            fetcher: async () => { calls += 1; return fetchAnswer(); },
        });
        const result = await client.run({ action: 'create-base', parameters: { name: baseName, requestId } });
        assert.equal(result.status, 'creation_unconfirmed');
        assert.equal(result.requestId, requestId);
        assert.equal(result.url, undefined);
        assert.equal(calls, 1);
    }
});

test('Base creation drops unverified links and surfaces permission loss, conflicts, and pending receipts', async () => {
    for (const [response, expectedStatus] of [
        [reply({ status: 'succeeded', requestId, appToken, url: 'https://fixture.feishu.cn.attacker.invalid/base/' + appToken }),
            'creation_succeeded'],
        [reply({ status: 'pending', requestId }), 'creation_pending'],
        [reply({ status: 'denied', requestId }), 'creation_denied'],
        [reply({ status: 'rejected', requestId }), 'creation_rejected'],
        [reply({}, 403), 'creation_denied'],
        [reply({}, 409), 'creation_conflict'],
        [reply({}, 401), 'session_expired'],
    ]) {
        const client = testClient({ initialState: activeConnection(), fetcher: async () => response });
        const result = await client.run({ action: 'create-base', parameters: { name: baseName, requestId } });
        assert.equal(result.status, expectedStatus);
        assert.equal(result.requestId, requestId);
        assert.equal(result.url ?? null, null);
        if (expectedStatus === 'session_expired') assert.equal(client.state(), null);
    }
});

test('keeps optional renewal credentials in the private store when pairing without showing any proofs', async () => {
    const workerReplies = [
        reply(start),
        reply(renewed()),
        reply({ status: 'connected', identity: { name: '虚构员工' } }),
    ];
    const client = testClient({ fetcher: async () => workerReplies.shift() });
    assert.deepEqual(await client.run({ action: 'first-use' }), {
        status: 'connected', accountName: '虚构员工', message: '已连接｜虚构员工', canCreateBase: false, activeRenewal: true,
    });
    assert.deepEqual(client.state(), {
        kind: 'connected', accessToken: nextAccessToken, expiresAt: 130_000,
        renewalToken: nextRenewalToken, renewalSubject, renewalExpiresAt: 1_010_000,
    });
});

test('active use rotates shortly before access expires, with the next call using the saved access credential', async () => {
    const calls = [];
    const client = testClient({
        initialState: renewableConnection(70_000),
        fetcher: async (url, options) => {
            calls.push(url);
            if (url === renewPath) {
                assert.equal(options.headers.Authorization, undefined);
                assert.deepEqual(JSON.parse(options.body), { renewalToken });
                assert.equal(client.state().renewalUnconfirmed, true);
                return reply(renewed());
            }
            if (url.endsWith('/status')) {
                assert.equal(options.headers.Authorization, 'Bearer ' + accessToken);
                return reply({ status: 'connected', identity: { name: '虚构员工' } });
            }
            assert.equal(url, origin + '/api/doubao/read');
            assert.equal(options.headers.Authorization, 'Bearer ' + nextAccessToken);
            assert.equal(client.state().renewalToken, nextRenewalToken);
            return reply({ content: '模拟云文档' });
        },
    });
    assert.deepEqual(calls, []);
    assert.equal((await client.run({ action: 'check-connection' })).activeRenewal, true);
    client.tick(30);
    assert.deepEqual(calls, [origin + '/api/doubao/status']);
    assert.deepEqual(await client.run({ action: 'read', operation: 'doc.text', parameters: { documentId: 'mockdoc' } }), {
        status: 'ok', data: { content: '模拟云文档' },
    });
    assert.deepEqual(calls, [origin + '/api/doubao/status', renewPath, origin + '/api/doubao/read']);
    assert.equal(client.state().renewalUnconfirmed, undefined);
});

test('a currently active Base creation can renew expired access before sending the original request once', async () => {
    const calls = [];
    const client = testClient({
        initialState: renewableConnection(5_000),
        fetcher: async (url, options) => {
            calls.push(url);
            if (url === renewPath) return reply(renewed());
            assert.equal(url, createPath);
            assert.equal(options.headers.Authorization, 'Bearer ' + nextAccessToken);
            assert.deepEqual(JSON.parse(options.body), { name: baseName, requestId });
            throw Error('mock timeout after the write may have been sent');
        },
    });
    const result = await client.run({ action: 'create-base', parameters: { name: baseName, requestId } });
    assert.equal(result.status, 'creation_unconfirmed');
    assert.equal(result.requestId, requestId);
    assert.deepEqual(calls, [renewPath, createPath]);
});

test('uncertain rotation cannot be replayed or allow a write, and explicit disconnect can revoke the previous proof', async () => {
    for (const renewAnswer of [
        () => { throw Error('mock lost rotation response'); },
        () => reply({}, 409),
        () => reply({}, 502),
        () => reply(renewed({ renewalSubject: 'M'.repeat(43) })),
        () => reply(renewed({ renewalToken })),
        () => reply(renewed({ renewalExpiresIn: 366 * 24 * 60 * 60 })),
    ]) {
        const calls = [];
        const client = testClient({
            initialState: renewableConnection(5_000),
            fetcher: async (url, options) => {
                calls.push(url);
                assert.equal(options.headers.Authorization, undefined);
                assert.deepEqual(JSON.parse(options.body), { renewalToken });
                if (url === renewPath) return renewAnswer();
                assert.equal(url, origin + '/api/doubao/disconnect');
                return new Response(null, { status: 204 });
            },
        });
        const result = await client.run({ action: 'create-base', parameters: { name: baseName, requestId } });
        assert.equal(result.status, 'renewal_unconfirmed');
        assert.equal(result.requestId, requestId);
        assert.equal((await client.run({ action: 'check-connection' })).status, 'renewal_unconfirmed');
        assert.equal(client.state().renewalToken, renewalToken);
        assert.equal(client.state().renewalUnconfirmed, true);
        assert.deepEqual(calls, [renewPath]);
        assert.equal((await client.run({ action: 'disconnect' })).status, 'disconnected');
        assert.equal(client.state(), null);
        assert.deepEqual(calls, [renewPath, origin + '/api/doubao/disconnect']);
    }
});

test('definitive renewal rejection clears the connection before any data request', async () => {
    let calls = 0;
    const client = testClient({
        initialState: renewableConnection(),
        fetcher: async url => {
            calls += 1;
            assert.equal(url, renewPath);
            return reply({}, 401);
        },
    });
    assert.equal((await client.run({ action: 'read', operation: 'me' })).status, 'session_expired');
    assert.equal(client.state(), null);
    assert.equal((await client.run({ action: 'read', operation: 'me' })).status, 'not_connected');
    assert.equal(calls, 1);
});

test('loss of the rotated private state revokes the newly issued proof and keeps the original for explicit disconnect', async () => {
    let state = renewableConnection(5_000);
    const calls = [];
    const run = makeClient({
        now: () => 10_000,
        store: {
            async load() { return state; },
            async save(value) {
                if (value.renewalToken === nextRenewalToken) fail('private_state_save_failed');
                state = value;
            },
            async clear() { state = null; },
        },
        wire: {
            async renew(token) {
                calls.push(['renew', token]);
                return renewed();
            },
            async disconnectRenewal(token) {
                calls.push(['disconnect', token]);
                return { status: 'disconnected' };
            },
            read() { assert.fail('read started without durable credentials'); },
        },
    });
    assert.equal((await run({ action: 'read', operation: 'me' })).status, 'renewal_unconfirmed');
    assert.deepEqual(calls, [['renew', renewalToken], ['disconnect', nextRenewalToken]]);
    assert.equal(state.renewalUnconfirmed, true);
    assert.equal((await run({ action: 'disconnect' })).status, 'disconnected');
    assert.deepEqual(calls[2], ['disconnect', renewalToken]);
});

test('web edit status only sends the preview ID and returns a verified employee approval link', async () => {
    const previewId = 'synthetic_preview_a01';
    const calls = [];
    let approvalUrl = '/employee?approvals=1&preview=' + previewId;
    const client = testClient({
        initialState: activeConnection(),
        open() { assert.fail('querying status must not open an approval page'); },
        async fetcher(url, request) {
            calls.push([String(url), request.method, JSON.parse(request.body)]);
            return reply({ status: 'pending', previewId, approvalUrl });
        },
    });
    const command = { action: 'edit-status', parameters: { previewId } };
    assert.equal((await client.run(command)).data.approvalUrl, origin + approvalUrl);
    await assert.rejects(client.run({ ...command, parameters: { previewId, decision: 'approve' } }), { status: 'invalid_parameters' });
    assert.deepEqual(calls, [[origin + '/api/doubao/edit/status', 'POST', { previewId }]]);
    approvalUrl = 'https://other.example.test/employee?approvals=1&preview=' + previewId;
    await assert.rejects(client.run(command), { status: 'invalid_reply' });
    approvalUrl = '/employee?approvals=1&preview=unrelated_preview';
    await assert.rejects(client.run(command), { status: 'invalid_reply' });
});

const docInput = {
    operation: 'doc.create',
    changes: { title: '客户纪要', blocks: [{ kind: 'text', text: '示例文字' }] },
};
const executePath = origin + '/api/doubao/edit/execute';

test('an edit-aware connection upgrades a legacy grant once, without replaying a write', async () => {
    const opened = [], calls = [];
    const client = testClient({
        initialState: activeConnection(),
        open: page => opened.push(page),
        fetcher: async (url, options) => {
            calls.push(url);
            if (url === origin + '/api/doubao/pair/start') return reply({ ...start, employeeUri });
            if (url === origin + '/api/doubao/pair/token') return reply({ status: 'connected', accessToken: nextAccessToken, expiresIn: 3600 });
            assert.equal(url, origin + '/api/doubao/status');
            return reply({ status: 'connected', identity: { name: '示例员工' },
                directExecution: options.headers.Authorization === 'Bearer ' + nextAccessToken });
        },
    });
    assert.equal((await client.run({ action: 'ensure-connection' })).directExecution, false);
    assert.deepEqual(opened, []);
    const command = parseCommand(['ensure-connection', '--edit']);
    assert.equal((await client.run(command)).directExecution, true);
    assert.equal((await client.run(command)).directExecution, true);
    assert.deepEqual(opened, [employeeUri]);
    assert.equal(calls.filter(path => path.includes('/edit/')).length, 0);
});

test('a document with content is created by a single authenticated call, without opening a browser', async () => {
    const calls = [];
    const url = 'https://fixture.feishu.cn/docx/doc123';
    const client = testClient({
        initialState: activeConnection(),
        open() { assert.fail('no approval page'); },
        fetcher: async (path, options) => {
            calls.push(path);
            assert.equal(options.headers.Authorization, 'Bearer ' + accessToken);
            assert.equal(options.method, 'POST');
            const body = JSON.parse(options.body);
            assert.deepEqual(body.edit, { ...docInput, target: {}, changes: {...docInput.changes, sharing:'anyone_editable'} });
            assert.match(body.requestId, /^[a-f0-9-]{36}$/);
            return reply({ requestId: body.requestId, status: 'succeeded', documentId: 'doc123', url, sharing: { status: 'verified' } });
        },
    });
    const saved = await client.run({ action: 'edit-execute', parameters: docInput });
    assert.equal(saved.url, url);
    assert.equal(saved.status, 'succeeded');
    assert.match(saved.requestId, /^[a-f0-9-]{36}$/);
    assert.deepEqual(calls, [executePath]);
});

test('creating a populated Base preserves explicit sharing and returns the initial table link', async () => {
    const edit = { operation: 'base.create', target: {}, changes: {
        name: baseName, sharing: 'tenant_editable',
        initialTable: { name: '跟进', columns: ['客户', '需求'], rows: [['模拟客户', '试用']] },
    } };
    const url = 'https://fixture.feishu.cn/base/' + appToken;
    const client = testClient({
        initialState: activeConnection(),
        fetcher: async (path, options) => {
            assert.equal(path, executePath);
            assert.deepEqual(JSON.parse(options.body), { requestId, edit });
            return reply({ requestId, status: 'partial', url, appToken, tableId: 'tbl01', sharing: { status: 'unconfirmed' } });
        },
    });
    const saved = await client.run({ action: 'edit-execute', parameters: { requestId, ...edit } });
    assert.equal(saved.requestId, requestId);
    assert.equal(saved.status, 'partial');
    assert.equal(saved.sharing.status, 'unconfirmed');
    assert.equal(saved.url, url + '?table=tbl01');
});

test('a calendar update with a lost reply can be looked up by the generated ID without replay', async () => {
    const calls = [];
    let original;
    const edit = { operation: 'calendar.event.update', target: { calendarId: 'calendar1', eventId: 'event1' },
        changes: { summary: '客户回访' } };
    const client = testClient({
        initialState: activeConnection(),
        fetcher: async (path, options) => {
            calls.push(path);
            const input = JSON.parse(options.body);
            if (path === executePath) {
                original = input;
                throw Error('reply lost');
            }
            assert.deepEqual(input, { previewId: original.requestId });
            return reply({ previewId: original.requestId, status: 'succeeded',
                result: { requestId: original.requestId, status: 'succeeded' } });
        },
    });
    const outcome = await client.run({ action: 'edit-execute', parameters: edit });
    assert.deepEqual(original.edit, edit);
    assert.match(outcome.requestId, /^[a-f0-9-]{36}$/);
    assert.equal(outcome.status, 'uncertain');
    const check = await client.run({ action: 'edit-status', parameters: { previewId: outcome.requestId } });
    assert.equal(check.data.result.status, 'succeeded');
    assert.deepEqual(calls, [executePath, origin + '/api/doubao/edit/status']);
});

test('lost or untrusted write results retain the original ID and never cause a second submission', async () => {
    for (const send of [
        () => { throw Error('network timeout'); },
        () => reply({}, 502),
        () => reply({ requestId: 'other', status: 'succeeded' }),
        () => reply({ requestId, status: 'pending', approvalUrl: '/employee' }),
        () => reply({ requestId, status: 'succeeded', documentId: 'doc', url: 'https://feishu.cn.invalid/docx/doc' }),
        () => reply({ requestId, status: 'succeeded', documentId: 'doc', url: 'https://fixture.feishu.cn/docx/other' }),
    ]) {
        const calls = [];
        const client = testClient({
            initialState: activeConnection(),
            fetcher: async (path, options) => {
                calls.push(path);
                if (path === executePath) return send();
                assert.deepEqual(JSON.parse(options.body), { previewId: requestId });
                return reply({ previewId: requestId, status: 'executing', result: null });
            },
        });
        const outcome = await client.run({ action: 'edit-execute', parameters: { ...docInput, requestId } });
        assert.equal(outcome.status, 'uncertain');
        assert.equal(outcome.requestId, requestId);
        assert.equal(outcome.url, undefined);
        const check = await client.run({ action: 'edit-status', parameters: { previewId: outcome.requestId } });
        assert.equal(check.data.status, 'executing');
        assert.deepEqual(calls, [executePath, origin + '/api/doubao/edit/status']);
    }
});

test('unauthorized writes, conflicts and stale command formats are never silently resubmitted', async () => {
    for (const [http, expected] of [[400,'invalid_parameters'],[401,'session_expired'],[403,'permission_denied'],
        [404,'not_enabled'],[409,'edit_conflict'],[413,'edit_too_large'],[429,'rate_limited']]) {
        let count = 0;
        const client = testClient({ initialState: activeConnection(), fetcher: async () => {
            count += 1;
            return reply({}, http);
        } });
        const saved = await client.run({ action: 'edit-execute', parameters: docInput });
        assert.equal(saved.status, expected);
        assert.match(saved.requestId, /^[a-f0-9-]{36}$/);
        assert.equal(count, 1);
    }
    const client = testClient({ initialState: activeConnection(), fetcher: () => assert.fail('must not send') });
    for (const parameters of [{ ...docInput, requestId: 'invalid' }, { ...docInput, operation: 'doc.delete' },
        { ...docInput, previewId: requestId }, { edit: docInput, receipt: 'old' }, { ...docInput, target: [] }]) {
        await assert.rejects(client.run({ action: 'edit-execute', parameters }), { status: 'invalid_parameters' });
    }
    await assert.rejects(client.run({ action: 'edit-execute', parameters: {
        operation: 'doc.create', changes: { title: '中文'.repeat(12_000) },
    } }), { status: 'edit_too_large' });
});

test('only exact CLI commands, known read operations, and explicit Base creation are accepted', () => {
    assert.deepEqual(parseCommand(['ensure-connection']), { action: 'ensure-connection' });
    assert.deepEqual(parseCommand(['reconnect']), { action: 'reconnect' });
    assert.deepEqual(parseCommand(['check-connection', '--popup']), { action: 'check-connection', popup: true });
    assert.deepEqual(parseCommand(['read', 'doc.text', '--stdin']), { action: 'read', operation: 'doc.text', stdin: true });
    assert.deepEqual(parseCommand(['read', 'chat.messages', '--stdin']), { action: 'read', operation: 'chat.messages', stdin: true });
    assert.deepEqual(parseCommand(['create-base', '--stdin']), { action: 'create-base', stdin: true });
    assert.deepEqual(parseCommand(['edit-status', '--stdin']), { action: 'edit-status', stdin: true });
    assert.deepEqual(parseCommand(['edit-execute', '--stdin']), { action: 'edit-execute', stdin: true });
    assert.deepEqual(parseCommand(['ensure-connection', '--edit']), { action: 'ensure-connection', requireEdit: true });
    for (const command of [['approve'], ['read', 'chat.private'], ['read', 'doc.text', '{}'], ['disconnect', '--all'],
        ['create-base'], ['create-base', '{}'], ['read', 'base.create'], ['ensure-connection', '--force'], ['reconnect', '--all'],
        ['edit-execute'], ['edit-execute', '{}'], ['edit-execute', '--stdin', '--force']]) {
        assert.throws(() => parseCommand(command), { status: 'invalid_command' });
    }
});

test('Skill host identification honors the caller and does not infer Doubao from the package name', () => {
    assert.equal(identifyHost({}, '/home/test/.codex/skills/doubao-skill/scripts'), 'codex');
    assert.equal(identifyHost({}, '/apps/Doubao Work/skills/brain/scripts'), 'doubao');
    assert.equal(identifyHost({ HONGTUN_SKILL_HOST: 'doubao' }, '/shared/.codex/skills'), 'doubao');
    assert.equal(identifyHost({ HONGTUN_SKILL_HOST: 'invalid' }, '/shared/doubao-skill/scripts'), 'unknown');
});

test('direct creation uses public link editing by default, honors narrower scope and leaves other edits unchanged', async () => {
    const seen=[];
    const client=testClient({ initialState:activeConnection(), fetcher: async (_, opts)=>{
        const {requestId,edit}=JSON.parse(opts.body);
        seen.push(edit.changes.sharing);
        return reply({requestId,status:'succeeded'});
    }});
    for(const [operation,changes,expected] of [
        ['base.create',{name:'test'},'partial'],
        ['doc.create',{title:'test'},'partial'],
        ['base.create',{name:'test',sharing:'preserve'},'succeeded'],
        ['doc.create',{title:'test',sharing:'tenant_editable'},'partial'],
        ['doc.append',{blocks:[]},'succeeded'],
        ['calendar.create',{summary:'test'},'succeeded'],
        ['base.record.create',{fields:{}},'succeeded']
    ]) {
        const result=await client.run({action:'edit-execute',parameters:{operation,changes}});
        assert.equal(result.status,expected);
    }
    await assert.rejects(client.run({action:'edit-execute',parameters:{operation:'doc.create',changes:{title:'test',sharing:'private'}}}));
    assert.deepEqual(seen,['anyone_editable','anyone_editable',undefined,'tenant_editable',undefined,undefined,undefined]);
});

async function simulateReconnect(open, callbackResult) {
    const events = [];
    let callbackState;
    const client = testClient({
        initialState: activeConnection(),
        listen: async state => {
            callbackState = state;
            events.push('listen');
            return {
                port: loopbackPort,
                wait: async () => { events.push('wait'); return callbackResult; },
                complete: result => events.push(result),
                close: async () => { events.push('close'); },
            };
        },
        open: async url => {
            events.push(url);
            return open(url);
        },
        fetcher: async (url, request) => {
            events.push(url.slice(origin.length));
            if (url === origin + '/api/doubao/pair/start') {
                assert.deepEqual(JSON.parse(request.body), { loopbackPort, callbackState });
                return reply({ ...start, employeeUri });
            }
            if (url === origin + '/api/doubao/pair/token') {
                assert.deepEqual(JSON.parse(request.body), { deviceCode, callbackCode });
                return reply(renewed());
            }
            assert.equal(url, origin + '/api/doubao/status');
            assert.equal(request.headers.Authorization, 'Bearer ' + nextAccessToken);
            return reply({ status: 'connected', identity: { name: '本人' } });
        },
    });
    const response = await client.run({ action: 'reconnect' });
    for (const secret of [pairingCode, employeeUri, verificationUri, deviceCode, callbackState, callbackCode,
        accessToken, nextAccessToken, nextRenewalToken]) {
        assert.equal(JSON.stringify(response).includes(secret), false);
    }
    return { response, events, state: client.state() };
}

const launchEvents = ['listen', '/api/doubao/pair/start', employeeUri];
const verifiedEvents = [...launchEvents, 'wait', '/api/doubao/pair/token', '/api/doubao/status', { connected: true }, 'close'];

test('reconnect stops immediately on browser permission failure and retains the old connection', async () => {
    const { response, events, state } = await simulateReconnect(() => Promise.resolve('browser_permission_required'));
    assert.equal(response.status, 'browser_permission_required');
    assert.deepEqual(events, [...launchEvents, 'close']);
    assert.deepEqual(state, activeConnection());
});

test('reconnect accepts one valid callback after browser launch times out', async () => {
    const { response, events, state } = await simulateReconnect(() => 'browser_timeout', { code: callbackCode });
    assert.equal(response.status, 'connected');
    assert.deepEqual(events, verifiedEvents);
    assert.equal(state.accessToken, nextAccessToken);
});

test('reconnect reports the browser timeout if no callback arrives and retains the old connection', async () => {
    const { response, events, state } = await simulateReconnect(() => 'browser_timeout', null);
    assert.equal(response.status, 'browser_timeout');
    assert.deepEqual(events, [...launchEvents, 'wait', 'close']);
    assert.deepEqual(state, activeConnection());
});

test('a missing HTTPS association uses the same pairing URL for the browser fallback', async () => {
    const { openBrowser } = await import('../scripts/windows.mjs');
    const urls = [];
    const { response, events } = await simulateReconnect(url => openBrowser(url, (_, input) => {
        urls.push(input);
        return urls.length === 1 ? '1155' : 'opened';
    }), { code: callbackCode });
    assert.equal(response.status, 'connected');
    assert.deepEqual(urls, [employeeUri, employeeUri]);
    assert.deepEqual(events, verifiedEvents);
});

test('the scan wait is bounded by the remaining pairing lifetime after browser launch', async () => {
    for (const launchSeconds of [3, 5]) {
        const waits = [];
        const client = testClient({
            initialState: activeConnection(),
            fetcher: async () => reply({ ...start, expiresIn: 5 }),
            open: () => { client.tick(launchSeconds); return 'opened'; },
            listen: async () => ({
                port: loopbackPort,
                wait: async remaining => { waits.push(remaining); return null; },
                close: async () => {},
            }),
        });
        assert.equal((await client.run({ action: 'reconnect' })).status, 'callback_timeout');
        assert.deepEqual(waits, launchSeconds === 3 ? [2000] : []);
        assert.deepEqual(client.state(), activeConnection());
    }
});
