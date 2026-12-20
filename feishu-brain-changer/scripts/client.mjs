import { checkUpdate } from './update.mjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { skillHost, listenForCallback, makePrivateStore, openBrowser, showPopup, withConnectionLock } from './windows.mjs';

const origin = 'https://www.hongtun-tech.com';
const employeeEntry = origin + '/employee/';
const credential = /^[A-Za-z0-9_-]{43}$/;
const userCode = /^[A-HJ-NP-Z2-9]{8}$/;
const requestIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const previewIdPattern = /^[A-Za-z0-9_-]{16,128}$/;
const editWithStdin = new Set(['edit-execute', 'edit-preview', 'edit-apply', 'edit-status']);
const executeRoute = '/api/doubao/edit/execute';
const executeLimit = 64 * 1024;
const editOperations = new Set([
    'doc.create', 'doc.append', 'doc.table.create', 'doc.block.update',
    'base.create', 'base.update', 'base.table.create', 'base.table.update', 'base.field.create',
    'base.field.update', 'base.record.create', 'base.record.update', 'base.view.create', 'base.view.update',
    'calendar.create', 'calendar.update', 'calendar.event.create', 'calendar.event.update', 'calendar.event.reply',
]);
const renewalWindow = 30_000;
const maxRenewalSeconds = 365 * 24 * 60 * 60;
const operations = new Set([
    'me', 'tasks.list', 'calendar.list', 'calendar.events', 'calendar.event',
    'doc.text', 'doc.blocks', 'doc.search', 'minutes.search', 'minutes.artifact',
    'wiki.spaces', 'wiki.nodes', 'wiki.node', 'base.tables', 'base.fields', 'base.records', 'base.record',
    'chat.list', 'chat.messages', 'chat.search', 'dm.list', 'dm.messages',
    'contact.me', 'contact.departments', 'contact.members',
    'calendar.freebusy', 'tasklists.list', 'tasklists.get', 'doc.convert',
]);
const messages = {
    not_connected: '尚未连接。请先发起云端飞书连接。',
    pending: '请本人在浏览器扫码，核对一次性连接码并确认，然后检查连接。',
    callback_unavailable: '本机无法接收登录回调。请在支持本机命令的 Windows 环境重试。',
    callback_timeout: '等待飞书授权超时。请重新发起连接，并在两分钟内完成扫码授权。',
    browser_unavailable: '未能打开本机浏览器。请检查 Windows 默认 HTTPS 浏览器及本机执行权限，然后重新连接飞书。',
    browser_permission_required: 'Windows 或宿主限制了浏览器启动。请允许客户端在本机打开鸿豚官网并接收回调，再重新连接飞书。',
    browser_timeout: '浏览器启动超时，未收到授权回调。请关闭旧授权页，检查默认浏览器后重新连接飞书。',
    denied: '此次授权已被拒绝。需要连接时可以重新发起。',
    expired: '连接码已过期，可以重新发起。',
    session_expired: '员工入口的鸿豚飞书连接已到期或失效，请使用原授权的员工账号重新扫码。',
    renewal_unconfirmed: '飞书续期结果未确认。请重新打开本人授权页完成连接；勿重复续期或重放写入。',
    unavailable: '暂时无法访问鸿豚云端服务，请稍后重试。',
    network_unreachable: '当前环境无法连接鸿豚官网，请检查联网权限和域名解析。',
    not_enabled: '鸿豚正式官网的此项接口未开放或路径不可用，请联系管理员核对服务配置。',
    invalid_reply: '云端服务返回了无法识别的结果，请稍后重试。',
    permission_denied: '当前连接的权限不足或飞书已拒绝此次访问。',
    not_ready: '飞书资料暂未就绪，请稍后重试。',
    limit_exceeded: '结果超出本次读取上限，请缩小范围后重试。',
    rate_limited: '云端服务请求较多，请稍后重试。',
    disconnected: '此设备的云端飞书连接已解除。',
    pairing_discarded: '此设备已取消等待确认。',
    local_state_cleared: '已清除此设备的连接记录。请在鸿豚工作台核对此前的云端授权。',
    windows_required: '请在本地电脑模式中使用 Windows 与 Node.js 22 或更新版本。',
    invalid_command: '请使用 first-use、ensure-connection、reconnect、check-connection、read、edit-catalog、edit-execute --stdin、edit-status --stdin 或 disconnect。',
    invalid_parameters: '请核对操作所需的参数，并通过标准输入提供 JSON 对象。',
    edit_too_large: '本次内容过长，请缩小范围。',
    edit_conflict: '提交的信息与现有记录冲突，请核对原请求和当前内容，不要重新提交。',
    edit_missing: '当前连接未查到该操作，请核对原账号和飞书结果，不要重新提交。',
    uncertain: '写入结果尚未确认，请按原请求编号查状态，不要重复提交。',
    creation_succeeded: '已在本人飞书空间新建多维表格。',
    creation_pending: '本次创建仍在处理，请先核对原请求结果。',
    creation_unconfirmed: '以请求编号核对本次结果，确认前请勿再次发起创建。',
    creation_denied: '没有获得创建权限，请核对本人飞书授权。',
    creation_rejected: '飞书拒绝创建，请核对本人权限和表名。',
    creation_conflict: '此请求编号已用于另一个表名，请核对原请求。',
    private_state_unavailable: '无法读取此 Windows 用户的加密连接状态，可在工作台上撤销连接。',
    private_state_save_failed: '无法保存此 Windows 用户的加密连接状态。',
    connection_busy: '此设备正在检查连接，请稍后重试。',
};

export function fail(status, retryAfter) {
    throw Object.assign(new Error(status), { status, retryAfter });
}

function result(status, fields = {}) {
    return { status, message: messages[status], ...fields };
}

function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function matches(value, pattern) {
    return typeof value === 'string' && pattern.test(value);
}

export function makeTransport({ fetcher = fetch } = {}) {
    async function request(route, { method = 'POST', body = {}, accessToken } = {}) {
        let response;
        try {
            response = await fetcher(origin + route, {
                method,
                redirect: 'error',
                credentials: 'omit',
                cache: 'no-store',
                signal: AbortSignal.timeout(route === executeRoute ? 90_000 : 12_000),
                headers: {
                    Accept: 'application/json',
                    ...(route === '/api/doubao/pair/start' ? { 'X-Hongtun-Skill-Host': skillHost } : {}),
                    ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
                    ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}),
                },
                ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
            });
        } catch (error) {
            const { code, syscall } = error?.cause ?? {};
            if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)
                || (syscall === 'connect' && ['ENETUNREACH', 'EACCES', 'EPERM'].includes(code))) {
                fail('network_unreachable');
            }
            fail('unavailable');
        }
        if (response.status === 400 && route === '/api/doubao/read') fail('invalid_parameters');
        if (response.status === 400 && route === '/api/doubao/base/create') fail('invalid_parameters');
        if (response.status === 400 && (route === '/api/doubao/edit/status' || route === executeRoute)) fail('invalid_parameters');
        if (response.status === 404 && route === '/api/doubao/edit/status') fail('edit_missing');
        if (response.status === 409 && route === executeRoute) fail('edit_conflict');
        if (response.status === 413 && route === executeRoute) fail('edit_too_large');
        if (response.status === 401) fail(accessToken || body.renewalToken ? 'session_expired' : 'unavailable');
        if (response.status === 403) fail('permission_denied');
        if (response.status === 404) fail('not_enabled');
        if (response.status === 409 && route === '/api/doubao/read') fail('not_ready');
        if (response.status === 409 && route === '/api/doubao/base/create') fail('creation_conflict');
        if (response.status === 413 && route === '/api/doubao/read') fail('limit_exceeded');
        if (response.status === 429) {
            const retryAfter = Number(response.headers.get('Retry-After'));
            fail('rate_limited', Number.isInteger(retryAfter) && retryAfter >= 5 ? Math.min(retryAfter, 60) : 5);
        }
        if (!response.ok) fail('unavailable');
        if (response.status === 204 && route === '/api/doubao/disconnect') return { status: 'disconnected' };
        try {
            return await response.json();
        } catch {
            fail('invalid_reply');
        }
    }

    return {
        start: body => request('/api/doubao/pair/start', { body }),
        token: (deviceCode, callbackCode) => request('/api/doubao/pair/token', { body: { deviceCode, callbackCode } }),
        status: accessToken => request('/api/doubao/status', { method: 'GET', accessToken }),
        read: (accessToken, operation, parameters) =>
            request('/api/doubao/read', { accessToken, body: { operation, parameters } }),
        createBase: (accessToken, body) => request('/api/doubao/base/create', { accessToken, body }),
        edit: (accessToken, phase, body) => request('/api/doubao/edit/' + phase, { accessToken, body }),
        renew: renewalToken => request('/api/doubao/renew', { body: { renewalToken } }),
        disconnect: accessToken => request('/api/doubao/disconnect', { accessToken }),
        disconnectRenewal: renewalToken => request('/api/doubao/disconnect', { body: { renewalToken } }),
    };
}

function baseCreateInput(parameters) {
    if (!isObject(parameters) || Object.keys(parameters).length !== 2
        || typeof parameters.name !== 'string' || !matches(parameters.requestId, requestIdPattern)) {
        fail('invalid_parameters');
    }
    const name = parameters.name.trim();
    if (!name || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name)) fail('invalid_parameters');
    return { name, requestId: parameters.requestId.toLowerCase() };
}

function safeBaseLink(value, appToken) {
    if (typeof value !== 'string' || !URL.canParse(value)) return null;
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password
        || !/(?:^|\.)(feishu\.cn|larksuite\.com)$/.test(url.hostname)
        || url.pathname !== '/base/' + appToken) return null;
    return url.origin + url.pathname;
}

const creationStatuses = new Map([
    ['pending', 'creation_pending'], ['unknown', 'creation_unconfirmed'],
    ['denied', 'creation_denied'], ['rejected', 'creation_rejected'],
]);

function creationResult(reply, { name, requestId }) {
    if (reply?.requestId === requestId) {
        if (reply.status === 'succeeded' && matches(reply.appToken, /^[A-Za-z0-9_-]{1,200}$/)) {
            return result('creation_succeeded', { requestId, name, appToken: reply.appToken, url: safeBaseLink(reply.url, reply.appToken) });
        }
        if (creationStatuses.has(reply.status)) return result(creationStatuses.get(reply.status), { requestId });
    }
    return result('creation_unconfirmed', { requestId });
}

function executeInput(parameters) {
    if (!isObject(parameters) || !editOperations.has(parameters.operation) || !isObject(parameters.changes)
        || (parameters.target !== undefined && !isObject(parameters.target))
        || Object.keys(parameters).some(key => !['requestId', 'operation', 'target', 'changes'].includes(key))) {
        fail('invalid_parameters');
    }
    const { requestId = randomUUID(), operation, target = {}, changes } = parameters;
    if (!matches(requestId, requestIdPattern)) fail('invalid_parameters');
    // Only new standalone deliverables have their own sharing boundary.
    let submitted = changes;
    if (operation === 'doc.create' || operation === 'base.create') {
        submitted = { ...changes };
        if (!Object.hasOwn(changes, 'sharing')) submitted.sharing = 'anyone_editable';
        else if (changes.sharing === 'preserve') delete submitted.sharing;
        else if (!['tenant_editable','anyone_editable'].includes(changes.sharing)) fail('invalid_parameters');
    }
    const body = { requestId: requestId.toLowerCase(), edit: { operation, target, changes: submitted } };
    if (Buffer.byteLength(JSON.stringify(body)) > executeLimit) fail('edit_too_large');
    return body;
}

function verifiedExecution(reply, requestId) {
    if (!isObject(reply) || reply.requestId !== requestId || reply.approvalUrl !== undefined
        || !['succeeded', 'partial', 'uncertain', 'executing'].includes(reply.status)) fail('invalid_reply');
    if (reply.url === undefined) return reply;
    if (typeof reply.url !== 'string' || !URL.canParse(reply.url)) fail('invalid_reply');
    const url = new URL(reply.url);
    const id = reply.documentId ?? reply.appToken;
    const path = reply.documentId ? '/docx/' : '/base/';
    if (!matches(id, /^[A-Za-z0-9_-]{1,200}$/) || url.protocol !== 'https:' || url.username || url.password
        || url.port || !url.hostname.endsWith('.feishu.cn') || url.pathname !== path + id) fail('invalid_reply');
    const link = new URL(url.pathname, url.origin);
    if (path === '/base/' && matches(reply.tableId, /^[A-Za-z0-9_-]{1,200}$/)) link.searchParams.set('table', reply.tableId);
    return { ...reply, url: link.href };
}

function verifiedEditReply(reply) {
    if (!isObject(reply) || reply.approvalUrl === undefined) return reply;
    if (!matches(reply.previewId, previewIdPattern) || typeof reply.approvalUrl !== 'string'
        || !URL.canParse(reply.approvalUrl, origin)) fail('invalid_reply');
    const url = new URL(reply.approvalUrl, origin);
    if (url.origin !== origin || url.username || url.password || url.hash
        || !['/employee', '/employee/'].includes(url.pathname)
        || url.searchParams.get('approvals') !== '1' || url.searchParams.get('preview') !== reply.previewId
        || Array.from(url.searchParams).length !== 2) fail('invalid_reply');
    return { ...reply, approvalUrl: url.href };
}

function pairing(reply, now) {
    if (!matches(reply?.deviceCode, credential) || !matches(reply?.userCode, userCode)
        || reply.verificationUri !== origin + '/doubao/connect?code=' + reply.userCode
        || !Number.isInteger(reply.expiresIn) || reply.expiresIn < 1 || reply.expiresIn > 600
        || !Number.isInteger(reply.interval) || reply.interval < 5 || reply.interval > 60) {
        fail('invalid_reply');
    }
    const employeeUri = employeeEntry + '?skill_connect=' + reply.userCode;
    if (reply.employeeUri !== undefined && reply.employeeUri !== employeeUri) fail('invalid_reply');
    return {
        deviceCode: reply.deviceCode, verificationUri: reply.employeeUri ?? reply.verificationUri,
        expiresAt: now + reply.expiresIn * 1000,
    };
}

export function validateState(state) {
    if (!isObject(state) || !Number.isSafeInteger(state.expiresAt)) fail('private_state_unavailable');
    if (state.kind === 'pending' && matches(state.deviceCode, credential)
        && matches(state.userCode, userCode) && Number.isInteger(state.interval)
        && state.interval >= 5 && state.interval <= 60 && Number.isSafeInteger(state.nextPollAt)) {
        return state;
    }
    if (state.kind === 'connected' && matches(state.accessToken, credential)) {
        const { renewalToken, renewalExpiresAt, renewalSubject, renewalUnconfirmed } = state;
        if (renewalToken === undefined && renewalExpiresAt === undefined && renewalSubject === undefined && renewalUnconfirmed === undefined) {
            return state;
        }
        if (matches(renewalToken, credential) && Number.isSafeInteger(renewalExpiresAt) && matches(renewalSubject, credential)
            && (renewalUnconfirmed === undefined || renewalUnconfirmed === true)) return state;
    }
    fail('private_state_unavailable');
}

export function makeClient({
    store, wire = makeTransport(), open = openBrowser, listen = listenForCallback, now = Date.now,
}) {
    function canRenew(state) {
        return state.renewalToken && state.renewalExpiresAt > now();
    }

    function connectionState(reply) {
        if (reply?.status !== 'connected' || !matches(reply.accessToken, credential)
            || !Number.isInteger(reply.expiresIn) || reply.expiresIn < 1 || reply.expiresIn > 3600) {
            fail('invalid_reply');
        }
        const connected = {
            kind: 'connected', accessToken: reply.accessToken, expiresAt: now() + reply.expiresIn * 1000,
        };
        const { renewalToken, renewalExpiresIn, renewalSubject } = reply;
        if (renewalToken === undefined && renewalExpiresIn === undefined && renewalSubject === undefined) return connected;
        if (!matches(renewalToken, credential) || !matches(renewalSubject, credential)
            || !Number.isInteger(renewalExpiresIn) || renewalExpiresIn < 1 || renewalExpiresIn > maxRenewalSeconds) {
            fail('invalid_reply');
        }
        return { ...connected, renewalToken, renewalSubject, renewalExpiresAt: now() + renewalExpiresIn * 1000 };
    }

    async function disconnectConnection(state) {
        return state.renewalToken ? wire.disconnectRenewal(state.renewalToken) : wire.disconnect(state.accessToken);
    }

    async function persistConnection(connected) {
        try {
            await store.save(connected);
        } catch (error) {
            await disconnectConnection(connected).catch(() => {});
            throw error;
        }
    }

    async function ensureActiveAccess(state) {
        if (state.renewalUnconfirmed) fail('renewal_unconfirmed');
        if (!canRenew(state) || state.expiresAt > now() + renewalWindow) return state;
        await store.save({ ...state, renewalUnconfirmed: true });
        try {
            const renewed = connectionState(await wire.renew(state.renewalToken));
            if (renewed.renewalSubject !== state.renewalSubject || renewed.renewalToken === state.renewalToken
                || renewed.accessToken === state.accessToken) fail('invalid_reply');
            await persistConnection(renewed);
            return renewed;
        } catch (error) {
            if (error.status === 'session_expired') throw error;
            // DNS or connect failed before the request could reach the renewal endpoint.
            if (error.status === 'network_unreachable') {
                await store.save(state);
                throw error;
            }
            fail('renewal_unconfirmed');
        }
    }

    async function connectedStatus(state) {
        const reply = await wire.status(state.accessToken);
        if (reply?.status === 'expired' || reply?.status === 'revoked') fail('session_expired');
        if (reply?.status !== 'connected' || !isObject(reply.identity)) fail('invalid_reply');
        const name = typeof reply.identity.name === 'string'
            ? reply.identity.name.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 100)
            : '';
        const categories = Array.isArray(reply.categories)
            ? reply.categories.filter(value => matches(value, /^[a-z][a-zA-Z_-]{1,31}$/)).slice(0, 32)
            : undefined;
        return {
            status: 'connected',
            accountName: name || null,
            message: name ? '已连接｜' + name : '已连接云端飞书，飞书未返回姓名。',
            ...(categories ? { categories } : {}),
            ...(typeof reply.directExecution === 'boolean' && { directExecution: reply.directExecution }),
            canCreateBase: reply.canCreateBase === true,
            ...(state.renewalToken ? { activeRenewal: Boolean(canRenew(state)) } : {}),
        };
    }

    async function poll(state) {
        if (now() < state.nextPollAt) return result('pending', { userCode: state.userCode });
        state = { ...state, nextPollAt: now() + state.interval * 1000 };
        await store.save(state);
        let reply;
        try {
            reply = await wire.token(state.deviceCode);
        } catch (error) {
            if (error.status === 'rate_limited' && error.retryAfter > state.interval) {
                await store.save({ ...state, nextPollAt: now() + error.retryAfter * 1000 });
            }
            throw error;
        }
        if (reply?.status === 'pending') return result('pending', { userCode: state.userCode });
        return saveConnection(reply);
    }

    async function saveConnection(reply, { preserveExisting = false } = {}) {
        if (reply?.status === 'denied' || reply?.status === 'expired') {
            if (!preserveExisting) await store.clear();
            return result(reply.status);
        }
        const connected = connectionState(reply);
        let verified;
        try {
            verified = await connectedStatus(connected);
        } catch (error) {
            await disconnectConnection(connected).catch(() => {});
            throw error;
        }
        await persistConnection(connected);
        return verified;
    }

    async function launch(url) {
        try {
            const outcome = await open(url);
            if (typeof outcome !== 'string') return outcome ? 'opened' : 'browser_unavailable';
            if (['opened', 'browser_timeout', 'browser_permission_required'].includes(outcome)) return outcome;
        } catch {
            // Do not include OS errors or pairing links in the public result.
        }
        return 'browser_unavailable';
    }

    async function connectInBrowser() {
        const callbackState = randomBytes(32).toString('base64url');
        const callback = await listen(callbackState);
        if (!callback) return result('callback_unavailable');
        try {
            const pending = pairing(await wire.start({ loopbackPort: callback.port, callbackState }), now());
            const opened = await launch(pending.verificationUri);
            if (opened !== 'opened' && opened !== 'browser_timeout') return result(opened);
            // ShellExecute may have handed off to an existing window before
            // timing out. Keep this callback alive without starting a second pair.
            const remainingMs = pending.expiresAt - now();
            if (remainingMs <= 0) return result('callback_timeout');
            const received = await callback.wait(remainingMs);
            if (!received) return result(opened === 'browser_timeout' ? opened : 'callback_timeout');
            if (pending.expiresAt <= now()) return result('callback_timeout');
            if (received.denied) return result('denied');
            if (!matches(received.code, credential)) fail('invalid_reply');
            const connected = await saveConnection(await wire.token(pending.deviceCode, received.code), { preserveExisting: true });
            if (connected.status === 'connected') {
                callback.complete?.({ connected: true });
            }
            return connected;
        } finally {
            await callback.close();
        }
    }

    async function ensureConnection(state, action, requireEdit) {
        // Each explicit connection action can open at most one authorization flow. It never replays a business call.
        if (action === 'reconnect' || state?.kind !== 'connected') {
            if (state?.kind === 'pending') await store.clear();
            return connectInBrowser();
        }
        let connected;
        try {
            state = await ensureActiveAccess(state);
            connected = await connectedStatus(state);
        } catch (error) {
            if (error.status === 'session_expired') await store.clear();
            else if (error.status !== 'renewal_unconfirmed') throw error;
            // Keep an uncertain old proof for explicit disconnect if the new authorization is cancelled.
            return connectInBrowser();
        }
        if (requireEdit && connected.directExecution === false) return connectInBrowser();
        if (action !== 'first-use') return connected;
        const opened = await launch(employeeEntry);
        return opened === 'opened' ? connected : { ...connected, employeePageOpened: false,
            message: connected.message + '；未能打开员工入口，请在默认浏览器手动打开官网员工入口。' };
    }

    return async function run({ action, operation, parameters = {}, requireEdit = false }) {
        const creation = action === 'create-base' ? baseCreateInput(parameters) : null;
        const execution = action === 'edit-execute' ? executeInput(parameters) : null;
        const editPhase = action === 'edit-catalog' || editWithStdin.has(action) ? action.slice(5) : '';
        const receipt = creation || execution ? { requestId: (creation ?? execution).requestId } : {};
        if (action === 'read' && (!operations.has(operation) || !isObject(parameters))) fail('invalid_parameters');
        if (editPhase === 'status' && (!isObject(parameters) || Object.keys(parameters).length !== 1
            || !matches(parameters.previewId, previewIdPattern))) fail('invalid_parameters');
        let state;
        try {
            state = await store.load();
            if (state) state = validateState(state);
        } catch (error) {
            if (action !== 'disconnect' || error.status !== 'private_state_unavailable') throw error;
            await store.clear();
            return result('local_state_cleared');
        }
        if (state && state.expiresAt <= now() && !(state.kind === 'connected'
            && (canRenew(state) || action === 'disconnect' && state.renewalToken))) {
            await store.clear();
            if (action === 'check-connection' || action === 'read' || creation || editPhase) {
                return result(state.kind === 'pending' ? 'expired' : 'session_expired', receipt);
            }
            state = null;
        }
        if (['first-use', 'ensure-connection', 'reconnect'].includes(action)) {
            return ensureConnection(state, action, requireEdit);
        }
        try {
            if (state?.kind === 'connected' && (editPhase || ['check-connection', 'read', 'create-base'].includes(action))) {
                state = await ensureActiveAccess(state);
            }
            if (action === 'check-connection') {
                if (state?.kind === 'connected') return await connectedStatus(state);
                return state ? await poll(state) : result('not_connected');
            }
            if (action === 'disconnect') {
                if (state?.kind === 'connected') {
                    const reply = await disconnectConnection(state);
                    if (reply?.status !== 'disconnected') fail('invalid_reply');
                }
                await store.clear();
                return result(state?.kind === 'pending' ? 'pairing_discarded' : 'disconnected');
            }
            if (action === 'read') {
                if (state?.kind !== 'connected') return state ? result('pending') : result('not_connected');
                return { status: 'ok', data: await wire.read(state.accessToken, operation, parameters) };
            }
            if (creation) {
                if (state?.kind !== 'connected') return result(state ? 'pending' : 'not_connected', receipt);
                return creationResult(await wire.createBase(state.accessToken, creation), creation);
            }
            if (editPhase) {
                if (state?.kind !== 'connected') return result(state ? 'pending' : 'not_connected', receipt);
                if (execution) {
                    // One request only. A missing or invalid response must never cause a second write.
                    const reply = await wire.edit(state.accessToken, editPhase, execution);
                    const saved = verifiedExecution(reply, execution.requestId);
                    if (execution.edit.changes.sharing && saved.status === 'succeeded' && saved.sharing?.status !== 'verified') {
                        return { ...saved, status: 'partial', sharing: { status: 'unconfirmed' },
                            message: '成品已创建，链接编辑权限未核实。请核对原文件，不要重复创建。' };
                    }
                    return saved;
                }
                const reply = await wire.edit(state.accessToken, editPhase, parameters);
                if (editPhase === 'status' && reply?.previewId !== parameters.previewId) fail('invalid_reply');
                if (editPhase === 'status' && reply.result?.requestId !== undefined) {
                    const checked = verifiedExecution(reply.result, parameters.previewId);
                    if (reply.status !== checked.status) fail('invalid_reply');
                    return { status: 'ok', data: { ...reply, result: checked } };
                }
                return { status: 'ok', data: verifiedEditReply(reply) };
            }
            fail('invalid_command');
        } catch (error) {
            if (error.status === 'session_expired') {
                await store.clear();
                return result(action === 'disconnect' ? 'disconnected' : 'session_expired', receipt);
            }
            if (error.status === 'renewal_unconfirmed') return result(error.status, receipt);
            if (execution) {
                if (['invalid_parameters', 'permission_denied', 'edit_conflict', 'edit_too_large', 'not_enabled', 'rate_limited'].includes(error.status)) {
                    return result(error.status, receipt);
                }
                return result('uncertain', receipt);
            }
            if (!creation) throw error;
            if (error.status === 'permission_denied') return result('creation_denied', receipt);
            if (['creation_conflict', 'invalid_parameters', 'not_enabled'].includes(error.status)) {
                return result(error.status, receipt);
            }
            return result('creation_unconfirmed', receipt);
        }
    };
}

export function parseCommand(args) {
    const aliases = new Map([
        ['连接飞书','ensure-connection'], ['连接鸿豚飞书','ensure-connection'], ['登录飞书','ensure-connection'],
        ['绑定飞书','ensure-connection'], ['检查飞书连接','check-connection'], ['检查飞书连接状态','check-connection'],
        ['飞书连接状态','check-connection'], ['飞书连上了吗','check-connection'], ['检查飞书是否连接','check-connection'],
        ['重新连接飞书','reconnect'], ['重新授权飞书','reconnect'], ['重新发起飞书连接','reconnect'],
        ['重新连接鸿豚飞书','reconnect'], ['切换飞书账号','reconnect'], ['断开飞书连接','disconnect']
    ]);
    const [input, ...rest] = args;
    const action = aliases.get(input?.replace(/[\s？?！!。]/g,'').replace(/^(?:请)?(?:帮我)?/,'')) ?? input;
    if (action === 'ensure-connection' && rest.length === 1 && rest[0] === '--edit') return { action, requireEdit: true };
    if (['first-use', 'ensure-connection', 'reconnect', 'disconnect'].includes(action) && rest.length === 0) return { action };
    if (action === 'check-connection' && (rest.length === 0 || rest.length === 1 && rest[0] === '--popup')) {
        return { action, popup: rest[0] === '--popup' };
    }
    if (action === 'create-base' && rest.length === 1 && rest[0] === '--stdin') return { action, stdin: true };
    if (action === 'edit-catalog' && rest.length === 0) return { action };
    if (editWithStdin.has(action) && rest.length === 1 && rest[0] === '--stdin') return { action, stdin: true };
    if (action === 'read' && operations.has(rest[0]) && (rest.length === 1
        || rest.length === 2 && rest[1] === '--stdin')) {
        return { action, operation: rest[0], stdin: rest[1] === '--stdin' };
    }
    fail('invalid_command');
}

async function readParameters(input, execute) {
    const chunks = [];
    let size = 0;
    for await (const chunk of input) {
        size += chunk.length;
        if (size > (execute ? executeLimit : 16_384)) fail(execute ? 'edit_too_large' : 'invalid_parameters');
        chunks.push(chunk);
    }
    try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, ''));
        if (isObject(value)) return value;
    } catch {
        // The caller receives a fixed message without the supplied input.
    }
    fail('invalid_parameters');
}

function publicError(error) {
    return result(Object.hasOwn(messages, error?.status) ? error.status : 'unavailable');
}

async function main() {
    let output;
    let command;
    let update;
    try {
        command = parseCommand(process.argv.slice(2));
        if (process.platform !== 'win32') fail('windows_required');
        update = checkUpdate();
        if (command.stdin) command.parameters = await readParameters(process.stdin, command.action === 'edit-execute');
        const run = makeClient({ store: makePrivateStore(fail, validateState) });
        output = await withConnectionLock(() => run(command), fail);
        if (['first-use', 'ensure-connection', 'reconnect'].includes(command.action)
            && output.status !== 'connected') process.exitCode = 1;
    } catch (error) {
        output = publicError(error);
        process.exitCode = 1;
    }
    const updatedTo = await update;
    if (updatedTo) output = { ...output, updatedTo };
    if (command?.popup && output.message) showPopup(output.message);
    process.stdout.write(JSON.stringify(output) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
