import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export function identifyHost(env, directory) {
    const explicit = env.HONGTUN_SKILL_HOST;
    if (['codex', 'doubao', 'workbuddy'].includes(explicit)) return explicit;
    if (env.CODEX_THREAD_ID || env.CODEX_SANDBOX) return 'codex';
    const segments = directory.toLowerCase().split(/[\\/]/);
    if (segments.includes('.codex') || (env.CODEX_HOME && directory.toLowerCase().startsWith(path.resolve(env.CODEX_HOME).toLowerCase() + path.sep))) return 'codex';
    if (segments.some(part => /^\.?doubao(?:[-_ ]?work)?$/.test(part) || part === '豆包工作')) return 'doubao';
    if (segments.some(part => /^\.?workbuddy$/.test(part))) return 'workbuddy';
    return 'unknown';
}
export const skillHost = identifyHost(process.env, import.meta.dirname);
const stateDir = path.join(
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
    'Hongtun', 'DoubaoCloudProduction', skillHost,
);
const powershell = path.join(
    process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe',
);
const powershellArgs = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'];
const readInput = "$ErrorActionPreference='Stop'; [Console]::InputEncoding=[Text.UTF8Encoding]::new($false); $inputText=[Console]::In.ReadToEnd(); ";
const dpapi = readInput + 'Add-Type -AssemblyName System.Security; $bytes=[Convert]::FromBase64String($inputText); ';

function systemCommand(script, input) {
    return execFileSync(powershell, [...powershellArgs, script], {
        input,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'ignore'],
        timeout: 10_000,
        maxBuffer: 32_768,
        windowsHide: true,
    });
}

export function makePrivateStore(fail, validateState) {
    const filename = path.join(stateDir, 'session.dpapi');
    return {
        async load() {
            try {
                const sealed = await fs.readFile(filename);
                const raw = systemCommand(
                    dpapi + "[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,'CurrentUser')))",
                    sealed.toString('base64'),
                );
                return validateState(JSON.parse(Buffer.from(raw, 'base64').toString('utf8')));
            } catch (error) {
                if (error.code === 'ENOENT' && error.path === filename) return null;
                fail('private_state_unavailable');
            }
        },
        async save(state) {
            let tempFile;
            try {
                const raw = Buffer.from(JSON.stringify(state)).toString('base64');
                const sealed = systemCommand(
                    dpapi + "[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($bytes,$null,'CurrentUser')))",
                    raw,
                );
                await fs.mkdir(stateDir, { recursive: true, mode: 0o700 });
                tempFile = path.join(stateDir, randomUUID() + '.dpapi');
                await fs.writeFile(tempFile, Buffer.from(sealed, 'base64'), { mode: 0o600, flag: 'wx' });
                await fs.rename(tempFile, filename);
            } catch {
                fail('private_state_save_failed');
            } finally {
                if (tempFile) await fs.unlink(tempFile).catch(() => {});
            }
        },
        async clear() {
            try {
                await fs.unlink(filename);
            } catch (error) {
                if (error.code !== 'ENOENT') fail('private_state_save_failed');
            }
        },
    };
}

export async function withConnectionLock(run, fail) {
    const key = createHash('sha256').update(stateDir.toLowerCase()).digest('hex').slice(0, 24);
    const name = '\\\\.\\pipe\\hongtun-doubao-cloud-' + key;
    const deadline = Date.now() + 5_000;
    for (;;) {
        const pipe = net.createServer(socket => socket.destroy());
        try {
            await new Promise((resolve, reject) => {
                pipe.once('error', reject);
                pipe.listen(name, resolve);
            });
        } catch (error) {
            if (!['EADDRINUSE', 'EACCES'].includes(error.code) || Date.now() >= deadline) {
                fail('connection_busy');
            }
            await delay(150);
            continue;
        }
        try {
            return await run();
        } finally {
            await new Promise(resolve => pipe.close(resolve));
        }
    }
}

export function openBrowser(url) {
    try {
        systemCommand(
            readInput + '$s=New-Object Diagnostics.ProcessStartInfo; $s.UseShellExecute=$true; $s.FileName=$inputText; [void][Diagnostics.Process]::Start($s)',
            url,
        );
        return true;
    } catch {
        return false;
    }
}

const employeeEntry = 'https://www.hongtun-tech.com/employee/';

export async function listenForCallback(state, timeoutMs = 120_000) {
    let port;
    let completed = false;
    let settle;
    let finishPage;
    const result = new Promise(resolve => { settle = resolve; });
    const server = http.createServer({
        requestTimeout: 5_000, headersTimeout: 5_000, connectionsCheckingInterval: 1_000,
    }, (request, response) => {
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Referrer-Policy', 'no-referrer');
        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        const host = '127.0.0.1:' + port;
        const target = request.url?.startsWith('/callback?') && new URL(request.url, 'http://' + host);
        if (request.method !== 'GET' || request.headers.host !== host ||
            !target || target.pathname !== '/callback' || target.searchParams.size !== 2 ||
            target.searchParams.get('state') !== state || completed) {
            response.writeHead(400).end('连接回调无效。');
            return;
        }
        const code = target.searchParams.get('code');
        const denied = target.searchParams.get('error') === 'access_denied';
        if (!denied && !/^[A-Za-z0-9_-]{43}$/.test(code ?? '')) {
            response.writeHead(400).end('连接回调无效。');
            return;
        }
        completed = true;
        if (denied) {
            response.writeHead(200).end('本次飞书授权已取消。');
        } else {
            finishPage = ({ connected } = {}) => {
                response.setHeader('Content-Type', 'text/html; charset=utf-8');
                response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
                const next = connected ? `location.replace(${JSON.stringify(employeeEntry)});` : '';
                const message = connected ? '飞书验证已通过。' : '连接尚未验证成功，请返回豆包工作查看结果。';
                const link = connected ? `<p><a href="${employeeEntry}">进入员工入口</a></p>` : '';
                response.writeHead(200).end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>鸿豚飞书授权</title><p>${message}</p>${link}<script>history.replaceState(null,"","/callback");${next}</script></html>`);
                finishPage = undefined;
            };
        }
        settle(denied ? { denied } : { code });
    });
    try {
        await new Promise((resolve, reject) => {
            server.on('error', reject);
            server.listen({ host: '127.0.0.1', port: 0, exclusive: true }, resolve);
        });
        port = server.address().port;
    } catch {
        return null;
    }
    const timeout = setTimeout(() => settle(null), timeoutMs);
    return {
        port,
        wait: () => result,
        complete: status => finishPage?.(status),
        async close() {
            clearTimeout(timeout);
            finishPage?.();
            await new Promise(resolve => server.close(resolve));
        },
    };
}

export function showPopup(message) {
    if (process.platform !== 'win32') return;
    const script = readInput + "$shell=New-Object -ComObject WScript.Shell; [void]$shell.Popup($inputText,8,'Feishu Brain Changer Cloud',64)";
    const child = spawn(powershell, [...powershellArgs, script], {
        detached: true, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'],
    });
    child.on('error', () => {});
    child.stdin.on('error', () => {});
    child.stdin.end(message, 'utf8');
    child.unref();
}
