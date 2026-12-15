import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('onboarding verifies the bundle, installs once per request and isolates the host', { skip: process.platform !== 'win32' }, async t => {
    const root = await mkdtemp(path.join(process.cwd(), '.onboarding-'));
    t.after(() => {
        assert.equal(path.dirname(root), process.cwd());
        assert.ok(path.basename(root).startsWith('.onboarding-'));
        return rm(root, { recursive: true, force: true });
    });
    const source = fileURLToPath(new URL('../', import.meta.url));
    const dest = path.join(root,'feishu-brain-changer');
    await cp(source, dest, {recursive:true});
    await mkdir(path.join(root,'scripts'));
    await cp(path.join(process.cwd(),'scripts/package-employee-skill.mjs'),path.join(root,'scripts/package-employee-skill.mjs'));
    await writeFile(path.join(dest,'scripts/client.mjs'),
        'import fs from "node:fs"; fs.appendFileSync(process.env.TEST_LOG,process.env.HONGTUN_SKILL_HOST+":"+process.argv[2]+";"); console.log(JSON.stringify({status:"connected",message:"fixture only"}))');
    // A caller may have a fixed RANDOM variable, and rapid launches must still use separate directories.
    const env={...process.env,RANDOM:'100',CODEX_HOME:path.join(root,'员工 测试'),LOCALAPPDATA:path.join(root,'local data'),TEST_LOG:path.join(root,'login.log')};
    if (env.TEST_FRESH_NODE === '1') {
        delete env.Path;
        delete env.PATH;
        env.PATH = path.join(process.env.SystemRoot,'System32');
    }
    const build=spawnSync(process.execPath,['scripts/package-employee-skill.mjs'],{cwd:root,encoding:'utf8'});
    assert.equal(build.status,0,build.stderr);
    const cwd=path.join(root,'dist/hongtun-feishu-setup');
    const run=()=>spawnSync(process.env.ComSpec,['/d','/c','start.cmd'],{cwd,env,windowsHide:true,encoding:'utf8',timeout:300000});
    for (let i=0;i<2;i++){
        const r=run();
        assert.equal(r.status,0,r.stderr+r.stdout);
        assert.match(r.stdout,/fixture only/);
    }
    if (env.TEST_FRESH_NODE === '1') {
        const [dir] = await readdir(path.join(env.LOCALAPPDATA,'Hongtun/runtime'));
        assert.deepEqual(await readdir(path.join(env.LOCALAPPDATA,'Hongtun/runtime',dir)),['node.exe']);
    }
    assert.equal((await readdir(path.join(env.CODEX_HOME,'skills'))).length,9);
    const stages = await readdir(path.join(env.LOCALAPPDATA,'Hongtun/packages'));
    assert.equal(stages.length, 2);
    assert.ok(stages.every(name => /^release-\d+\.\d+\.\d+-[a-f0-9-]{36}$/i.test(name)));
    await writeFile(path.join(cwd,'package.zip'),'broken');
    assert.equal(run().status,5);
    assert.equal(await readFile(env.TEST_LOG,'utf8'),'codex:first-use;codex:first-use;');
});
