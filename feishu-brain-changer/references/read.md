# 飞书查询

包内客户端运行 `node scripts/client.mjs read <operation>`，需要参数时加 `--stdin` 并提供 JSON 对象。使用实际授权资源的标识与过滤范围。权限拒绝时核对该员工的授权和资源访问权限，禁止改用应用或其他员工身份。

| 查询意图 | 接口 | 参数 |
| --- | --- | --- |
| 本人身份、飞书待办、本人主日历 | `me`、`tasks.list`、`calendar.list` | 无 |
| 本人日程列表 | `calendar.events` | `start`、`end`（Unix 秒，时间范围最长 30 天） |
| 本人日程详情 | `calendar.event` | `eventId`（从日程列表获得） |
| 云文档正文、文档块 | `doc.text`、`doc.blocks` | `documentId`（对应飞书链接的 `/docx/` 标识）。文档块支持可选 `pageSize`、`pageToken` |
| 搜索云文档 | `doc.search` | `query`，可选 `offset` |
| 知识库空间、子节点、节点 | `wiki.spaces`、`wiki.nodes`、`wiki.node` | 分别使用可选分页、`spaceId` 与可选 `parentToken`/分页、`token` |
| 多维表格的数据表、字段与记录 | `base.tables`、`base.fields`、`base.records`、`base.record` | `appToken`。字段和记录还需 `tableId`。单条记录还需 `recordId`。列表支持分页 |
| 可访问的群及群消息 | `chat.list`、`chat.messages` | 可选分页。读取消息用 `chatId`、`start`、`end`（Unix 秒，最长 30 天） |
| 本人参与的单聊 | `dm.list`、`dm.messages` | 仅在员工指定单聊或明确对象时读取。列表支持分页。用列表返回的 `chatId` 和指定时间范围读取文本消息 |
| 在本人加入的群查找关键词 | `chat.search` | `chatId`、`query`、`start`、`end`（Unix 秒，最长 30 天），支持分页 |
| 本人资料、可见子部门和部门成员 | `contact.me`、`contact.departments`、`contact.members` | 部门和成员查询使用 `departmentId`，支持分页。查询本人或部门成员时可按需传入 `fields` |
| 本人主日历忙闲 | `calendar.freebusy` | `start`、`end`（Unix 秒，最长 30 天） |
| 可访问的任务清单 | `tasklists.list`、`tasklists.get` | 列表支持分页。详情使用 `tasklistGuid` |
| 文本转换为飞书文档块预览 | `doc.convert` | `content`，可选 `format`（`plain` 或 `markdown`） |
| 本人参加或主持的会议纪要 | `minutes.search` | `start`、`end`（最长 30 天）。可选 `query`、`relation`（`participant` 或 `owner`）、`pageSize`、`pageToken` |
| 纪要资料 | `minutes.artifact` | `minuteToken`，并使用找到该纪要时的相同搜索参数与页码 |

本人授权并完成连接后，可直接用上述通讯录 `read` 接口按需查询可见部门、所属部门、工号和手机号，无需逐次审批。仅当用户明确需要时，使用 `--stdin` 在 `fields` 数组中指定 `departmentIds`（所属部门）、`employeeNumber`（工号）或 `phone`（手机号）。例如查询本人工号时，在 `contact.me` 中传入 `{"fields":["employeeNumber"]}`。未指定字段时沿用基本资料。只展示本次请求需要且接口实际返回的信息。未返回的字段不猜测，不改用应用身份补查。

可选分页参数为 `pageSize` 和 `pageToken`。Windows 当前用户的加密连接状态由脚本维护。将查询结果限制在当前请求需要的范围，避免把原文或连接状态写入共享文件。
