import assert from 'node:assert/strict';
import test from 'node:test';
import {cp,mkdtemp,readFile,writeFile,rm,mkdir,rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {checkUpdate, files, newer, replaceFiles} from '../scripts/update.mjs';
import {parseCommand} from '../scripts/client.mjs';

test('employee phrases select one operation, without implicit reauthorization',()=>{
    for(const phrase of ['连接飞书','帮我连接鸿豚飞书','登录飞书']) assert.equal(parseCommand([phrase]).action,'ensure-connection');
    for(const phrase of ['检查飞书连接','请帮我检查飞书连接状态','飞书连上了吗？']) assert.deepEqual(parseCommand([phrase]),{action:'check-connection',popup:false});
    assert.equal(parseCommand(['重新连接飞书']).action,'reconnect');
    assert.throws(()=>parseCommand(['不要断开飞书连接']));
});

test('only stable releases in ascending order',()=>{
    assert.ok(newer('1.10.0','1.9.9'));
    for(const value of ['1.9.0','1.8.9','1.9.1-beta','../evil','01.10.0',null]) assert.equal(newer(value,'1.9.0'),false);
});

async function fixture(t) {
    const root=await mkdtemp(path.join(process.cwd(),'.release-test-'));
    t.after(()=>rm(root,{force:true,recursive:true}));
    const target=path.join(root,'installed');
    const source=path.join(root,'feishu-brain-changer');
    await cp(path.resolve(import.meta.dirname,'..'),source,{recursive:true});
    await mkdir(path.join(root,'scripts'));
    await cp('scripts/package-employee-skill.mjs',path.join(root,'scripts/package-employee-skill.mjs'));
    const build=spawnSync(process.execPath,['scripts/package-employee-skill.mjs'],{cwd:root,env:{...process.env,GITHUB_SHA:'e'.repeat(40)},encoding:'utf8'});
    assert.equal(build.status,0,build.stderr);
    const downloads=path.join(root,'dist');
    const meta=JSON.parse(await readFile(path.join(downloads,'latest.json')));
    assert.equal(meta.commit,'e'.repeat(40));
    const zip=await readFile(path.join(downloads,'feishu-brain-changer-'+meta.version+'.zip'));
    assert.equal(meta.sha256,createHash('sha256').update(zip).digest('hex'));
    const data=Object.fromEntries(await Promise.all(files.map(async f=>[f,await readFile(path.join(source,f))])));
    const old={...data,'SKILL.md':Buffer.from('---\nname: feishu-brain-changer\nmetadata:\n  version: "1.0.0"\n---\n'),
        'scripts/client.mjs':Buffer.from('old client'),'scripts/windows.mjs':Buffer.from('old windows')};
    await replaceFiles(target,old);
    await writeFile(path.join(target,'custom.txt'),'keep');
    return {target,meta,zip,data,old};
}

test('every launch checks the official feed, installs a verified ZIP once and preserves local settings',async t=>{
    const {target,meta,zip,data}=await fixture(t);
    const calls=[];
    const request=async (url,opts)=>{
        assert.equal(opts.redirect,'error');
        assert.equal(opts.credentials,'omit');
        calls.push(url);
        return new Response(url.endsWith('latest.json')?JSON.stringify(meta):zip);
    };
    assert.equal(await checkUpdate(target,request),meta.version);
    await checkUpdate(target,request);
    const base='https://raw.githubusercontent.com/Harmin-SH/Hongtun-tech-skill/main/';
    assert.deepEqual(calls,[base+'latest.json',base+'feishu-brain-changer-'+meta.version+'.zip',base+'latest.json']);
    for(const f of files) assert.deepEqual(await readFile(path.join(target,f)),data[f]);
    assert.equal(await readFile(path.join(target,'custom.txt'),'utf8'),'keep');
});

test('network failure, bad digest, interrupted install and stale concurrent upgrade preserve the old copy',async t=>{
    const {target,meta,data,old}=await fixture(t);
    await checkUpdate(target,async url=>{
        assert.ok(url.endsWith('latest.json'));
        return new Response(JSON.stringify({...meta,commit:null}));
    });
    await checkUpdate(target,async()=>{throw Error('offline')});
    await checkUpdate(target,async url=>new Response(url.endsWith('latest.json')?JSON.stringify(meta):'corrupted'));
    await assert.rejects(replaceFiles(target,data,'1.0.1'));
    let count=0;
    await assert.rejects(replaceFiles(target,data,'1.0.0',async(a,b)=>{
        if(++count===2) throw Error('file busy');
        await rename(a,b);
    }));
    assert.equal(count,2);
    for(const f of files) assert.deepEqual(await readFile(path.join(target,f)),old[f]);
});
