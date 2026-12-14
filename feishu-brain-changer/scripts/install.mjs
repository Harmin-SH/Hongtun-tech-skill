import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const files = ['SKILL.md', 'scripts/client.mjs', 'scripts/windows.mjs', 'scripts/install.mjs',
    'scripts/setup.cmd', 'references/modules.json', 'references/edit-and-share.md', 'references/feishu-app-scopes.json'];
const sourceRoot = fileURLToPath(new URL('../', import.meta.url));

function runClient(clientPath) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [clientPath, 'first-use'], {
            stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
            env: { ...process.env, HONGTUN_SKILL_HOST: process.env.HONGTUN_SKILL_HOST || 'codex' },
        });
        let output = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', chunk => {
            output += chunk;
            if (output.length > 16_384) child.kill();
        });
        child.once('error', reject);
        child.once('close', code => {
            try {
                const reply = JSON.parse(output);
                resolve({ ...reply, commandSucceeded: code === 0 });
            } catch {
                reject(new Error('连接结果无法确认，请重新检查连接。'));
            }
        });
    });
}

async function main() {
    const args = process.argv.slice(2);
    if (!(args.length === 0 || args.length === 2 && args[0] === '--destination' && args[1])) {
        throw new Error('请使用 node scripts/install.mjs，或通过 --destination 指定宿主的技能目录。');
    }
    if (process.platform !== 'win32' || Number(process.versions.node.split('.')[0]) < 22) {
        throw new Error('请在 Windows 本地电脑模式中使用 Node.js 22 或更新版本。');
    }
    const codexRoot = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    const targetRoot = path.resolve(args[1] || path.join(codexRoot, 'skills', 'feishu-brain-changer'));
    const modules = JSON.parse(await readFile(path.join(sourceRoot, 'references/modules.json'), 'utf8'));
    const host = process.env.HONGTUN_SKILL_HOST || 'codex';
    const extras = [];
    if (host === 'codex') {
        for (const key of ['base','calendar','doc','im','task','wiki','minutes','contact']) {
            const [title, instructions] = modules[key];
            const name = 'hongtun-feishu-' + key;
            const directory = path.join(path.dirname(targetRoot), name);
            const file = path.join(directory, 'SKILL.md');
            const previous = await readFile(file, 'utf8').catch(e => {
                if (e.code !== 'ENOENT') throw e;
                return null;
            });
            const marker = '<!-- hongtun-managed:' + name + ' -->';
            if (previous !== null && !previous.includes(marker)) throw new Error('已有同名自定义技能，已停止安装以免覆盖：' + name);
            const content = [
                '---', 'name: ' + name, 'description: 使用鸿豚员工本人授权处理飞书' + title + '。', '---', marker,
                '# 鸿豚飞书' + title, '',
                '先读取相邻目录 ../feishu-brain-changer/SKILL.md，遵循其中的账号检查、授权和操作约束。仅使用该目录的鸿豚客户端。不得通过其他账号、工具或网页操作飞书数据。所有写入均须先展示完整预览并由本人在官网确认，绝不代批。', '',
                instructions, '',
            ].join('\n');
            extras.push({ directory, file, content });
        }
    }
    // Validate the complete package before changing any installed files.
    const contents = await Promise.all(files.map(file => readFile(path.join(sourceRoot, file))));
    for (const [index, relative] of files.entries()) {
        const target = path.join(targetRoot, relative);
        if (path.resolve(sourceRoot).toLowerCase() !== targetRoot.toLowerCase()) {
            await mkdir(path.dirname(target), { recursive: true });
            await writeFile(target, contents[index]);
        }
        const hash = value => createHash('sha256').update(value).digest('hex');
        if (hash(await readFile(target)) !== hash(contents[index])) throw new Error('安装文件核对失败，请重新安装。');
    }
    for (const { directory, file, content } of extras) {
        await mkdir(directory, { recursive: true });
        await writeFile(file, content);
        if (await readFile(file, 'utf8') !== content) throw new Error('专业模块安装校验未通过。');
    }
    if (extras.length) process.stdout.write('已配置 8 个鸿豚飞书专业技能。\n');
    process.stdout.write('Skill 已安装并核对，正在打开鸿豚官网登录。请本人完成飞书扫码授权。\n');
    const connection = await runClient(path.join(targetRoot, 'scripts', 'client.mjs'));
    if (typeof connection.message === 'string') process.stdout.write(connection.message + '\n');
    if (!connection.commandSucceeded || connection.status !== 'connected') {
        throw new Error('Skill 文件已保留，连接尚未完成，请处理上方提示后重新运行首次连接。');
    }
}

try {
    await main();
} catch (error) {
    // Filesystem/OS details can contain private paths; only our own fixed messages are shown.
    const message = error?.code ? '安装或连接未完成，请检查目录权限及完整安装包后重试。' : error.message;
    process.stderr.write(message + '\n');
    process.exitCode = 1;
}
