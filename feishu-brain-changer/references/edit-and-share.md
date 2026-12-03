# 编辑及共享

1. 豆包工作调用 `node scripts/client.mjs edit-catalog`。Codex 调用 `feishu_edit` 的 `catalog`。按结果中的目标与变更 schema 组装请求。
2. 豆包工作运行 `node scripts/client.mjs edit-preview --stdin`，传入 `{operation,target,changes}`。Codex 使用 `phase: "preview"` 及相同的 `edit`。先向员工展示目标、完整正文或所有单元格、变更和链接范围。
3. 员工在当前对话明确确认后，豆包工作用 `edit-apply --stdin` 提交 `{edit,previewId,receipt}`。Codex 用 `phase: "apply"`、原 `edit` 及 `approval: {previewId,receipt}`。确认过期、目标变化或重新连接时，重新预览并向员工确认。
4. 以执行结果的 `status` 和 `sharing.status` 为准。部分成功或者结果不明时，保留返回的资源标识和已完成步骤，先在飞书核对，避免重复写入。

新建新版文档、会议纪要和多维表格时，按要求设置 `changes.sharing: "anyone_editable"`，在预览中醒目标明「互联网上任何获得链接的人可编辑」。发现员工、客户或公司内部资料时，先核对拟发布范围。老资源沿用其实际协作权限。飞书组织策略拒绝共享时，已创建的资源可继续使用，向员工明确链接权限未确认。

示例使用测试内容。

```json
{"operation":"doc.create","target":{},"changes":{"title":"测试会议纪要","blocks":[{"kind":"text","text":"决议：下周复核样例清单。"}],"sharing":"anyone_editable"}}
```

知识来源仍按员工实际用户授权读取。原生飞书妙记的录音、转写和总结需要妙记专用用户权限。当前权限清单不包含这些 scope，会议纪要以经授权资料或用户提供的内容生成新版云文档。

后台的两项应用身份权限由飞书管理员管理。它们不会出现在员工扫码授权里，也不会让员工连接以机器人身份发消息或替他人改协作权限。
