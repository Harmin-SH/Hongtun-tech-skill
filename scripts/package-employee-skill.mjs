import { mkdir, readFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../feishu-brain-changer/', import.meta.url));
const destination = new URL('../dist/', import.meta.url);
const frontMatter = (await readFile(new URL('../feishu-brain-changer/SKILL.md', import.meta.url), 'utf8')).split(/^---\s*$/m)[1];
const version = frontMatter?.match(/^  version: "(\d+\.\d+\.\d+)"\s*$/m)?.[1];
if (!version) throw new Error('Employee Skill version is missing');
const archive = fileURLToPath(new URL(`feishu-brain-changer-${version}.zip`, destination));
import { files } from '../feishu-brain-changer/scripts/update.mjs';
await mkdir(destination, { recursive: true });
await rm(archive, { force: true });
const command = process.platform === 'win32' || process.platform === 'darwin'
  ? ['tar', ['--format', 'zip', '-cf', archive, ...files]]
  : ['zip', ['-q', '-X', archive, ...files]];
const result = spawnSync(command[0], command[1], { cwd: source, stdio: 'inherit' });
if (result.error || result.status !== 0) throw result.error ?? new Error('Employee Skill packaging failed');

import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
const payload = await readFile(archive);
const hash = createHash('sha256').update(payload).digest('hex');
const commit = process.env.GITHUB_SHA || spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).stdout?.trim();
await writeFile(new URL('latest.json',destination), JSON.stringify({ version, sha256:hash,
  ...(/^[a-f0-9]{40}$/.test(commit) && {commit}) }));
const starter = new URL('hongtun-feishu-setup/', destination);
await mkdir(starter, { recursive: true });
await writeFile(new URL('SKILL.md', starter), `---
name: hongtun-feishu-setup
description: 员工说“安装鸿豚飞书 Skill，并连接我的飞书账号”或要求首次安装鸿豚飞书时使用。仅负责安装与连接。
---
在 Windows 上从本目录运行一次 .\\start.cmd，等待员工本人扫码。提示员工本人核对官网账号，禁止代替授权。只按输出报告安装和连接结果，失败时说明阻断点，切勿重新开启多个标签或重试业务操作。无需另装 Lark 工具或配置 MCP。日常业务使用已安装的 feishu-brain-changer。
`);
await writeFile(new URL('package.zip', starter), payload);
await writeFile(new URL('start.cmd', starter), String.raw`@echo off
setlocal EnableExtensions DisableDelayedExpansion
if not defined LOCALAPPDATA exit /b 2
"%SystemRoot%\System32\certutil.exe" -hashfile "%~dp0package.zip" SHA256 | "%SystemRoot%\System32\findstr.exe" /i /x "${hash}" >nul || exit /b 5
set "batchId="
for /f %%G in ('%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -Command "[Guid]::NewGuid().ToString()"') do set "batchId=%%G"
if not defined batchId exit /b 3
set "stage=%LOCALAPPDATA%\Hongtun\packages\release-${version}-%batchId%"
mkdir "%stage%" || exit /b 3
"%SystemRoot%\System32\tar.exe" -xf "%~dp0package.zip" -C "%stage%" || exit /b 6
"%stage%\scripts\setup.cmd"
`.replace(/\r?\n/g, '\r\n'));
const bundle = fileURLToPath(new URL(`hongtun-codex-onboarding-${version}.zip`, destination));
await rm(bundle, { force: true });
const args = ['SKILL.md','start.cmd','package.zip'].map(n => 'hongtun-feishu-setup/' + n);
const pack = spawnSync(command[0], [...command[1].slice(0, -files.length-1), bundle, ...args],
    { cwd: fileURLToPath(destination), stdio: 'inherit' });
if (pack.error || pack.status !== 0) throw pack.error ?? new Error('Onboarding bundle failed');
