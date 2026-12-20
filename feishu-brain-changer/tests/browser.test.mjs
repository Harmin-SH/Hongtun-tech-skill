import assert from 'node:assert/strict';
import test from 'node:test';
import { openBrowser } from '../scripts/windows.mjs';
import { parseCommand } from '../scripts/client.mjs';

const url = 'https://www.hongtun-tech.com/employee/?skill_connect=ABCD2345';

test('only explicit reauthorization phrases force a new pairing', () => {
    for (const phrase of ['请帮我重新发起飞书连接', '重新连接鸿豚飞书', '切换飞书账号']) {
        assert.deepEqual(parseCommand([phrase]), { action: 'reconnect' });
    }
    assert.equal(parseCommand(['连接飞书']).action, 'ensure-connection');
    assert.throws(() => parseCommand(['不要重新发起飞书连接']));
});

test('only a missing HTTPS program or association selects system Edge, once, using stdin', () => {
    for (const first of ['2', '3', '1155']) {
        const calls = [];
        const result = openBrowser(url, (script, input) => {
            calls.push({ script, input });
            return calls.length === 1 ? first : 'opened';
        });
        assert.equal(result, 'opened');
        assert.equal(calls.length, 2);
        assert.match(calls[0].script, /UseShellExecute = \$true/);
        assert.match(calls[1].script, /GetFolderPath/);
        assert.match(calls[1].script, /msedge\.exe/);
        for (const call of calls) {
            assert.equal(call.input, url);
            assert.equal(call.script.includes('ABCD2345'), false);
        }
    }
});

test('launch success, policy denial, timeouts and unknown failures never open another window', () => {
    for (const [outcome, expected] of [
        ['opened', 'opened'], ['5', 'browser_permission_required'], ['1260', 'browser_permission_required'],
        ['1460', 'browser_timeout'], ['', 'browser_unavailable'], ['1223', 'browser_unavailable'],
        ['EPERM', 'browser_permission_required'], ['EACCES', 'browser_permission_required'],
        ['ETIMEDOUT', 'browser_timeout'], ['ENOENT', 'browser_unavailable'],
    ]) {
        let count = 0;
        const result = openBrowser(url, () => {
            count++;
            if (outcome.startsWith('E')) throw Object.assign(new Error(url), { code: outcome });
            return outcome;
        });
        assert.equal(result, expected);
        assert.equal(count, 1);
    }
});
