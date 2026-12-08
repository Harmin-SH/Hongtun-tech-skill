# 编辑及共享

1. 包内客户端调用 `node scripts/client.mjs edit-catalog`；继续使用已授权远程 MCP 时，调用 `feishu_edit` 的 `catalog`。按结果中的目标与变更 schema 组装请求。
2. 包内客户端运行 `node scripts/client.mjs edit-preview --stdin`，传入 `{operation,target,changes}`；远程 MCP 使用 `phase: "preview"` 及相同的 `edit`。
3. Codex 中，员工当前已清楚要求新建文档或多维表格，且目标、内容和分享范围明确时，`doc.create`、`base.create` 预览通过后立即在同一轮提交原 `edit` 和预览回执。包内客户端用 `edit-apply --stdin` 提交 `{edit,previewId,receipt}`；远程 MCP 用 `approval: {previewId,receipt}` 调用 `phase: "apply"`。用户的创建指令就是此次创建授权，无须让员工再回复「确认创建」。仅草拟、编辑已有资源、分享范围未明确时，按实际请求先展示预览并取得需要的确认。豆包工作和 WorkBuddy 在员工确认预览后才提交。安装和登录不批准任何业务写入；用户要求每次编辑先批准时优先遵守该要求。
4. 以执行结果的 `status` 和 `sharing.status` 为准。部分成功或者结果不明时，保留返回的资源标识和已完成步骤，先在飞书核对，避免重复写入。

新建新版文档、会议纪要和多维表格时，按要求设置 `changes.sharing: "anyone_editable"`，在预览中醒目标明「互联网上任何获得链接的人可编辑」。发现员工、客户或公司内部资料时，先核对拟发布范围。老资源沿用其实际协作权限。飞书组织策略拒绝共享时，已创建的资源可继续使用，向员工明确链接权限未确认。

示例使用测试内容。

```json
{"operation":"doc.create","target":{},"changes":{"title":"测试会议纪要","blocks":[{"kind":"text","text":"决议：下周复核样例清单。"}],"sharing":"anyone_editable"}}
```

知识来源仍按员工实际用户授权读取。原生飞书纪要搜索与资料读取分别需要 `minutes:minutes.search:read` 和 `minutes:minutes.artifacts:read`，以连接返回的实际类别和接口结果为准；不能据此推定可下载所有录音或完整转写。会议纪要以经授权资料或用户提供的内容生成新版云文档。

后台的两项应用身份权限由飞书管理员管理。它们不会出现在员工扫码授权里，也不会让员工连接以机器人身份发消息或替他人改协作权限。
