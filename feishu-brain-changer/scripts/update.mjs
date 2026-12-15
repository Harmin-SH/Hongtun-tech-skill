import {createHash, randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {lstat, readFile, writeFile, rename, unlink, mkdir, rmdir, mkdtemp, rm, stat} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

export const files = ['scripts/windows.mjs', 'scripts/install.mjs', 'scripts/setup.cmd',
    'references/modules.json', 'references/edit-and-share.md', 'references/feishu-app-scopes.json',
    'references/read.md', 'scripts/update.mjs', 'scripts/client.mjs', 'SKILL.md'];
const origin = 'https://raw.githubusercontent.com/Harmin-SH/Hongtun-tech-skill/main/';
const versionPattern = /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/;
const hash = data => createHash('sha256').update(data).digest('hex');
const versionOf = text => String(text).match(/^  version: "([0-9.]+)"\s*$/m)?.[1];
const run = promisify(execFile);
export function newer(candidate, current) {
    if (typeof candidate !== 'string' || !versionPattern.test(candidate) || !versionPattern.test(current)) return false;
    const b = current.split('.').map(Number);
    const a = candidate.split('.').map(Number);
    const i = a.findIndex((n,i) => n !== b[i]);
    return i !== -1 && a[i] > b[i];
}

async function download(request, name, timeout, max) {
    const res = await request(origin + name, {signal:AbortSignal.timeout(timeout), redirect:'error',
        credentials:'omit', cache:'no-store'});
    if (res.status !== 200 || res.redirected || Number(res.headers.get('content-length')) > max) throw Error('download');
    const chunks = [];
    for await (const data of res.body) {
        if ((max -= data.length) < 0) throw Error('size');
        chunks.push(data);
    }
    return Buffer.concat(chunks);
}

async function unpack(zip) {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'hongtun-update-'));
    try {
        const archive = path.join(dir,'package.zip');
        await writeFile(archive,zip,{flag:'wx'});
        // GNU tar on the Linux release runner cannot unpack ZIP archives.
        const linux = process.platform === 'linux';
        const tar = process.platform==='win32' ? path.join(process.env.SystemRoot,'System32','tar.exe') : linux ? 'unzip' : 'tar';
        const extract = async args => (await run(tar,args,{encoding:'buffer',timeout:3000,maxBuffer:512*1024,windowsHide:true})).stdout;
        const names = (await extract([linux ? '-Z1' : '-tf',archive])).toString().trimEnd().split(/\r?\n/);
        if (names.length !== files.length || !files.every(f=>names.includes(f))) throw Error('entries');
        // Stream only known files to memory. Never extract supplied paths or links to disk.
        const data = {};
        for (const f of files) {
            data[f] = await extract([linux ? '-p' : '-xOf',archive,f]);
            if (!data[f].length) throw Error('empty');
        }
        return data;
    } finally { await rm(dir,{recursive:true,force:true}); }
}

async function localFile(file) {
    try {
        if (!(await lstat(file)).isFile()) throw Error('not a regular file');
        return await readFile(file);
    } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
}

// Same-directory replacement keeps unrelated files and employee credentials intact.
export async function replaceFiles(root, data, expected, move = rename) {
    const lock = path.join(root,'.hongtun-update-lock');
    await mkdir(root,{recursive:true});
    try { await mkdir(lock); }
    catch (err) {
        if (err.code!=='EEXIST' || Date.now()-(await stat(lock)).mtimeMs < 120000) throw err;
        await rmdir(lock);
        await mkdir(lock);
    }
    const pending=[], changed=[];
    try {
        const head = await localFile(path.join(root,'SKILL.md'));
        if (expected && versionOf(head)!==expected) throw Error('concurrent change');
        if (head && newer(versionOf(head),versionOf(data['SKILL.md']))) throw Error('已安装较新版本，请直接使用。');
        for (const name of ['scripts','references']) {
            const dir=path.join(root,name);
            await mkdir(dir,{recursive:true});
            if (!(await lstat(dir)).isDirectory()) throw Error('directory');
        }
        for (const f of files) {
            const dest=path.join(root,f), old=await localFile(dest);
            if (old?.equals(data[f])) continue;
            const tmp=dest+'.'+randomUUID()+'.tmp';
            pending.push({dest,tmp,old});
            await writeFile(tmp,data[f],{flag:'wx'});
            if (!(await readFile(tmp)).equals(data[f])) throw Error('verification');
        }
        for (const item of pending) {
            await move(item.tmp,item.dest);
            changed.push(item);
        }
    } catch (e) {
        for (const {dest,old} of changed.reverse()) {
            if (old) await writeFile(dest,old);
            else await unlink(dest);
        }
        throw e;
    } finally {
        await Promise.all(pending.map(({tmp})=>unlink(tmp).catch(()=>{})));
        await rmdir(lock).catch(()=>{});
    }
}

export async function checkUpdate(root=path.resolve(import.meta.dirname,'..'), request=fetch) {
    try {
        // Never patch a developer checkout.
        if (await stat(path.join(root,'tests/client.test.mjs')).catch(()=>null)) return;
        const current=versionOf(await readFile(path.join(root,'SKILL.md')));
        const info=JSON.parse((await download(request,'latest.json',1500,2048)).toString());
        if (!/^[a-f0-9]{40}$/.test(info.commit) || !newer(info.version,current) || !/^[a-f0-9]{64}$/.test(info.sha256)) return;
        const zip=await download(request,'feishu-brain-changer-'+info.version+'.zip',8000,1024*1024);
        if(hash(zip)!==info.sha256) throw Error('hash');
        const data=await unpack(zip);
        if(versionOf(data['SKILL.md'])!==info.version || !/^name: feishu-brain-changer\r?$/m.test(data['SKILL.md'])) throw Error('identity');
        await replaceFiles(root,data,current);
        return info.version;
    } catch { return undefined; } // An unavailable release service must not trigger a login or repeat any employee action.
}
