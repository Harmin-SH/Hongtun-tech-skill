import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, readdir, cp, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('installer verifies files, preserves host configuration and starts login from the installed copy',
    { skip: process.platform !== 'win32' }, async t => {
        const root = await mkdtemp(path.join(process.cwd(), '.install-test-'));
        t.after(() => {
            assert.equal(path.dirname(root), process.cwd());
            assert.ok(path.basename(root).startsWith('.install-test-'));
            return rm(root, { recursive: true, force: true });
        });
        const source = fileURLToPath(new URL('../', import.meta.url));
        const packageRoot = path.join(root, 'package');
        await cp(source, packageRoot, { recursive: true });
        const target = path.join(root, 'host', 'skills', 'feishu-brain-changer');
        const log = path.join(root, 'login-command.txt');
        await mkdir(target, { recursive: true });
        await writeFile(path.join(target, 'custom-setting.txt'), 'keep this setting');
        const config = path.join(root, 'host', 'config.toml');
        await writeFile(config, 'test_config = true\n');
        await writeFile(path.join(packageRoot, 'scripts', 'client.mjs'),
            'import fs from "node:fs"; fs.writeFileSync(process.env.HONGTUN_TEST_NODE_LOG, JSON.stringify(process.argv.slice(1)));\n'
            + 'process.stdout.write(JSON.stringify({status:"connected",message:"fixture connected"}));\n');
        const result = spawnSync(process.execPath, [path.join(packageRoot, 'scripts', 'install.mjs'), '--destination', target], {
            env: { ...process.env, HONGTUN_SKILL_HOST: 'codex', HONGTUN_TEST_NODE_LOG: log },
            encoding: 'utf8', windowsHide: true, timeout: 15_000,
        });
        assert.equal(result.status, 0, result.stderr);
        const plugins = (await readdir(path.dirname(target))).filter(name => name.startsWith('hongtun-feishu-'));
        assert.equal(plugins.length, 8);
        for (const plugin of plugins) {
            const content = await readFile(path.join(path.dirname(target), plugin, 'SKILL.md'), 'utf8');
            assert.ok(content.includes('name: ' + plugin) && content.includes('edit-execute'));
            assert.match(content, /不扩大已有文件权限/);
            assert.doesNotMatch(content, /先展示完整预览/);
        }
        assert.match(result.stdout, /fixture connected/);
        assert.deepEqual(JSON.parse(await readFile(log, 'utf8')), [path.join(target, 'scripts', 'client.mjs'), 'first-use']);
        assert.equal(await readFile(config, 'utf8'), 'test_config = true\n');
        assert.equal(await readFile(path.join(target, 'custom-setting.txt'), 'utf8'), 'keep this setting');
        for (const relative of ['SKILL.md', 'scripts/client.mjs', 'scripts/windows.mjs', 'scripts/install.mjs', 'scripts/setup.cmd',
            'scripts/update.mjs', 'references/read.md', 'references/modules.json', 'references/edit-and-share.md', 'references/feishu-app-scopes.json']) {
            assert.deepEqual(await readFile(path.join(target, relative)), await readFile(path.join(packageRoot, relative)));
        }
        assert.deepEqual((await readdir(path.join(target, 'scripts'))).sort(), ['client.mjs', 'install.mjs', 'setup.cmd', 'update.mjs', 'windows.mjs']);
    });
