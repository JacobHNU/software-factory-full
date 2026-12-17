# 软件工厂

这是一套可以跑起来的软件工厂。它把工单从分诊做到交付报告：风险分级、阶段清单、独立的计划批评者和验证者、按工单隔离的 git worktree、真正执行的门禁，以及默认不合并。

教学用的微型工厂用 `red` / `green` 参数代替验证结果。这里的流水线会执行配置里的命令，并按退出码决定通过、打回还是停下来等人。

演示应用是 [splitbill](examples/splitbill)，基线是公开仓库的 `abc970ae8ad4d27342c75609c18857864ed2e16e`。基线上有两个故意留下的缺陷：1000 分钱分给 3 个人会少 1 分，CSV 导出打印的是原始分值而不是两位小数。

## 环境

- Node.js 22 或更新版本（用 `--experimental-strip-types` 直接跑 TypeScript，不需要先编译）
- 跑 splitbill 演示时需要 [Bun](https://bun.sh)。工厂会把 `~/.bun/bin` 加进子进程的 `PATH`
- 开发依赖只有 TypeScript 和 `@types/node`，用来做 `tsc --noEmit`

不需要模型 API，也不需要 GitHub 登录。流水线使用内置的确定性智能体。打开真正的 GitHub PR、跑需要 `uvx` 的技能校验，才需要额外的工具和登录。

## 安装并跑测试

```bash
npm install
npm test
npm run typecheck
```

`npm test` 覆盖章程判定、路径守卫（含 `sed -i` 和重定向）、稳定端口、并发池、两次验证拒绝后通过、第三次拒绝停在 `needs-human`，以及 splitbill 的 02 / 03 / 05 / 06。

## 一条命令看完演示

```bash
./bin/factory demo
```

这条命令会把 `examples/splitbill` 复制到临时目录，建一个基线提交，安装依赖，然后：

| 工单 | 结果 |
| --- | --- |
| 03 CSV 格式 | 低风险，自动批准，导出从 `,300` 变成 `,3.00`，停在评审 |
| 02 分钱余数 | 低风险，自动批准；`check-cents` 从失败变为通过；撤回修复后同一检查再次失败 |
| 05 受保护路径 | 分诊直接拒绝，不建 worktree |
| 06 hono 大版本 | 高风险，停在等人批准，`package.json` 仍是 `hono` 3.12.12 |

两次验证拒绝后再通过、以及三次拒绝停在 `needs-human`，由 `npm test` 里的夹具仓库覆盖（`test/pipeline.test.ts`）。演示命令本身不模拟这两条，以免和 splitbill 的真门禁混在一起。

一次真实演示的输出在 [docs/演示输出.md](docs/演示输出.md)。

## 指到自己的 splitbill 副本

```bash
./bin/factory init --repo /path/to/splitbill
./bin/factory import --repo /path/to/splitbill
./bin/factory ready --repo /path/to/splitbill 03
./bin/factory run --repo /path/to/splitbill 03
./bin/factory status --repo /path/to/splitbill
./bin/factory dashboard --repo /path/to/splitbill --html /tmp/factory.html
./bin/factory merge --repo /path/to/splitbill 03
```

`merge` 永远返回 `merged: false`。交付报告写在目标仓库的 `.factory-runner/reports/<id>.md`，里面分开写「机器已验证」和「仍需人看」。

人的命令：

```bash
./bin/factory approve --repo /path/to/splitbill 06
./bin/factory revise  --repo /path/to/splitbill 03
./bin/factory retry   --repo /path/to/splitbill <id>
./bin/factory cancel  --repo /path/to/splitbill <id>
```

`approve` 只在计划清单齐了之后把工单放进 `build`，不会自动继续跑。接着再执行 `factory run`。`retry` 不能从 `refused` 起步。

## 在浏览器里操作

```bash
./bin/factory ui
```

不传 `--repo` 时，界面会在仓库旁的 `.factory-ui/splitbill` 准备一份 splitbill 副本：复制示例、做基线提交、`init`、`import`，并在有 bun 时安装依赖。浏览器打开打印出来的地址（默认 `http://127.0.0.1:4173/`）就能点。已有的演示工作区会沿用，工单进度还在。

指定自己的副本、端口或监听地址：

```bash
./bin/factory ui --repo /path/to/splitbill --port 4173 --host 127.0.0.1
npm run ui -- --repo /path/to/splitbill
```

界面里可以：

- 看十二列工单看板。点开一张工单，看状态流转、阶段清单、计划与批评、验证命令和退出码、拒绝次数、worktree、端口、交付报告和运行笔记
- 对当前工单执行 `ready`、`run`、`approve`、`revise`、`retry`、`cancel`。当前状态用不了的按钮会说明原因
- 点「请求合并」。工厂仍然不合并，界面展示 `requestMerge` 返回的 `merged: false` 和原因
- 看章程、风险档和受保护路径。在路径守卫面板里试 `sed -i`、重定向、`git push --force`。调用的是同一套 `evaluateGuard`，命令不会被执行
- 看阶段技能和领域技能，以及这张工单按路径命中了哪一份
- 看工作流、git worktree、`ports.json` 和并发池
- 看阶段清单、批评者与验证者的结果、门禁退出码、撤回证明和保留测试。自报的 `claimedGreen` 不参与判定
- 读交付报告，机器已验证和仍需人看是分开的
- 看例程和教训。可以填模拟时间，触发 `routines tick`
- 一键把演示工单 03、02、05、06 跑一遍。已经不在收件箱的工单不会被重置

`merge` 没有旁路。自动合并在类型和运行器里都是 `false`。

到期例程是真的时钟判断，不是注释：

```bash
./bin/factory routines tick --repo /path/to/splitbill
./bin/factory routines tick --repo /path/to/splitbill --now 2026-12-16T00:01:00Z
```

## 换一个会调用模型的智能体

默认入口是 `src/agents/entry.ts`。它从 stdin 读 JSON，往 stdout 写一个 JSON 对象，日志走 stderr。父进程 `src/pipeline.ts` 不导入建造者、批评者或验证者的实现，而是按角色再起一个进程。

要换成模型，让 `runTicket(repo, id, { agentEntry })` 指向一个遵守同一协议的命令。批评者和验证者仍然必须是单独的进程：建造者可以在响应里写 `claimedGreen: true`，父进程的 `judgeVerification` 不读这个字段，只读记录下来的退出码。

确定性建造者不会做 hono 4 这类大版本迁移。人批准之后如果再跑，建造会停在 `needs-human`，并说明需要人或模型来做迁移。

## 文档

- [docs/架构与设计思路.md](docs/架构与设计思路.md)：六课、六层，以及每条边界为什么存在
- [docs/实现逻辑.md](docs/实现逻辑.md)：模块、状态机、一次工单怎么走、改行为时该动哪个文件
- [docs/演示输出.md](docs/演示输出.md)：`./bin/factory demo` 的一次真实输出
