# 编辑及共享

1. 包内客户端调用 `node scripts/client.mjs edit-catalog`；继续使用已授权远程 MCP 时，调用 `feishu_edit` 的 `catalog`。按结果中的目标与变更 schema 组装请求。
2. 包内客户端运行 `node scripts/client.mjs edit-run --stdin`，传入 `{operation,target,changes}`；远程 MCP 使用 `phase: "preview"` 及相同的 `edit`。
3. 预览返回 `approvalUrl` 时，给员工该官网链接，由本人在网页「待确认」查看变更并处理。在任一客户端中都不要代点确认或再次执行这项写入。包内客户端可用 `edit-status --stdin` 提交 `{previewId}` 读取进度，员工也可在网页「处理记录」查看结果。
4. 已开启免逐笔审批时，edit-run 会提交与预览绑定的写入并返回结果。MCP 预览明确返回 approvalRequired=false 及签名回执时，直接用原 edit 和 approval 执行 apply。只想查看变更时使用 edit-preview，该命令只生成预览。若返回需要本人确认的直接提交回执，先向本人展示目标账号、完整内容、变更前后和共享范围。等本人看完并明确批准该版本后，才用 edit-apply --stdin 提交原 {edit,previewId,receipt}，或在正式 MCP 中用 phase: "apply" 和原 approval、edit 提交。任何变动或过期均须重新预览、批准。
5. 以执行结果的 `status` 和 `sharing.status` 为准。部分成功或者结果不明时，保留返回的资源标识和已完成步骤，先在飞书核对，避免重复写入。

新建新版文档、会议纪要和多维表格时，仅在本人明确要求公开编辑时设置 `changes.sharing: "anyone_editable"`，在预览中醒目标明「互联网上任何获得链接的人可编辑」。发现员工、客户或公司内部资料时，先核对拟发布范围。老资源沿用其实际协作权限。飞书组织策略拒绝共享时，已创建的资源可继续使用，向员工明确链接权限未确认。

示例使用测试内容。

```json
{"operation":"doc.create","target":{},"changes":{"title":"测试会议纪要","blocks":[{"kind":"text","text":"决议：下周复核样例清单。"}]}}
```

知识来源仍按员工实际用户授权读取。妙记基础信息、媒体、统计和转写授权与纪要搜索分别核验。原生飞书纪要搜索与资料读取分别需要 `minutes:minutes.search:read` 和 `minutes:minutes.artifacts:read`，以连接返回的实际类别和接口结果为准；不能据此推定可下载所有录音或完整转写。会议纪要以经授权资料或用户提供的内容生成新版云文档。

后台的三项应用身份权限由飞书管理员管理。它们不会出现在员工扫码授权里，也不会让员工连接以机器人身份发消息或替他人改协作权限。
