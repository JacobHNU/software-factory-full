# 软件工厂

这是一套可以跑起来的软件工厂。它把工单从分诊做到交付报告：风险分级、阶段清单、独立的计划批评者和验证者、按工单隔离的 git worktree、真正执行的门禁，以及默认不合并。

教学用的微型工厂用 `red` / `green` 参数代替验证结果。这里的流水线会执行配置里的命令，并按退出码决定通过、打回还是停下来等人。

演示应用是 [splitbill](examples/splitbill)，基线是公开仓库的 `abc970ae8ad4d27342c75609c18857864ed2e16e`。基线上有两个故意留下的缺陷：1000 分钱分给 3 个人会少 1 分，CSV 导出打印的是原始分值而不是两位小数。

## 环境

- Node.js 22 或更新版本（用 `--experimental-strip-types` 直接跑 TypeScript，不需要先编译）
- 跑 splitbill 演示时需要 [Bun](https://bun.sh)。工厂会把 `~/.bun/bin` 加进子进程的 `PATH`
- 开发依赖只有 TypeScript 和 `@types/node`，用来做 `tsc --noEmit`

不配模型密钥时，流水线使用内置的确定性智能体，AIOps 走离线演示，不需要模型 API，也不需要 GitHub 登录。打开真正的 GitHub PR、跑需要 `uvx` 的技能校验，才需要额外的工具和登录。配了 OpenAI 兼容接口之后，下面的顾问调用会打到真实模型。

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

## 规范、设计包和 WPF 检查

目标仓库可以用 `.factory/routes.yml` 增补技能路由和受保护路径。没有这个文件时用内置路由。同名 glob 以仓库文件为准，其余内置项仍然生效。示例在 `template/routes.example.yml`。语言规范模板在 `template/norms/`。

```bash
./bin/factory standards --repo /path/to/app
./bin/factory standards add --repo /path/to/app --heading "页面不写死颜色" --body "用 UnionRes 的资源键"
./bin/factory standards import --repo /path/to/app --file team-lessons.md
./bin/factory design-check --repo /path/to/app
./bin/factory wpf-catalog --repo /path/to/wpf
./bin/factory wpf-check --repo /path/to/wpf
```

`standards` 列出识别到的语言栈、语言和界面技能、教训标题和设计包。`add` / `import` 写入 `.factory-runner/memory/lessons.md`，下一次分诊和计划会读到，计划必须点名这些 `## ` 标题。

设计包放在 `docs/designs/<slug>/spec.md`。前言里的 `target` 是 `backend`、`web` 或 `wpf`，并可以指向 OpenAPI、JSON Schema、SQL 和 `design.png`、`state-*.png`。工单正文写 `Design: docs/designs/<slug>`，或在工单前言写 `designPack`。计划批评者会核对这些验收条目；验证者把覆盖结果记成退出码，由 `judgeVerification` 读取。

`wpf-catalog` 扫描资源字典，写出键名、类型、`TargetType` 和源文件。`wpf-check` 在 Linux、macOS、Windows 上检查硬编码颜色、目录里没有的资源键、代码隐藏里的业务逻辑，以及 Prism 的 `BindableBase` / `DelegateCommand` / `AutoWireViewModel`。仓库若引用 `UIShell.OSGi.dll`（csproj 的 `Reference`、`using UIShell.OSGi`，或 Bundle 形态的 `Manifest.xml`），再检查清单、`IBundleActivator` 的 `Start` / `Stop`，以及扩展点和视图是否对齐。纯 Prism 仓库不会因为没有插件清单而失败。通过时退出码 0，并打印 `FACTORY_GATES: status=GREEN`。它不启动 Windows 界面。真机画面仍要用 Windows Runner 加 FlaUI 或 WinAppDriver，写在计划的人工检查里。

```bash
./bin/factory guardrails-check --repo /path/to/app
./bin/factory review-check --repo /path/to/app
```

`guardrails-check` 和 `review-check` 是同一条工程红线检查，覆盖 `.ts`、`.js`、`.cs`、`.py`、`.java`、`.cpp`。阻断项是空的 `catch` / `except: pass`、源码里的密钥字面量，以及把值拼进 `SELECT` / `INSERT` / `UPDATE` / `DELETE`。`debugger`、`eval` 和看不出超时的外部调用只警告。通过时退出码 0，并打印 `FACTORY_GATES` 行。清单在 `template/checklists/engineering-review.json`，对照说明在 `docs/工程红线与代码评审清单.md`。

SDK 风格工程（`<TargetFramework>net8.0-windows</TargetFramework>`）的门禁仍是 `dotnet build` / `dotnet test`。经典 .NET Framework 4.7.2（`<TargetFrameworkVersion>v4.7.2</TargetFrameworkVersion>`、`ToolsVersion`、`packages.config`）使用 `csharp-netfx` / `wpf-netfx472` 预设：`nuget restore`、`msbuild /p:Configuration=Release /t:Rebuild /m`、`vstest.console.exe`，再加上 `factory wpf-check`。`nuget`、`msbuild`、`vstest` 只在 Windows 上执行；在 Linux 或 macOS 上这些门禁会说明需要 Windows runner，而不是报一条看不懂的找不到命令。Windows CI 模板在 `template/workflows/wpf-netfx472-windows.yml`。

内置技能：`skills/lang-csharp`、`lang-cpp`、`lang-java`、`lang-python`、`ui-web`、`ui-wpf`、`engineering-guardrails`、`security-and-reliability`。目标仓库 `.claude/skills/<name>/SKILL.md` 优先于工厂同名技能。没有 `package.json` 脚本时，`factory init` 会按识别到的语言写入 `dotnet`、`cmake`、`mvn` / `gradle` 或 `pytest` 门禁。`engineering-guardrails` 只在源码没有命中更具体技能时进入上下文；`security-and-reliability` 跟着接口、数据和 SQL 路径走。`.factory/routes.yml` 可以改这些 glob。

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

打开后默认是流水线控制台，不是六层架构的平铺导航：

- **流水线**：指标卡（总数、门禁通过率、待审批、阻断、评审中、并发池）、待人工处理队列，以及每张工单一行的阶段进度（分诊 → 计划 → 建造 → 验证 → 评审）。可以切到十二列看板。
- 行上和队列里可以直接 `待领取`、`运行流水线`、`批准`、`退回修订`、`重试`。点「请求合并」仍然只展示 `requestMerge` 返回的 `merged: false` 和原因。
- 点开一张工单，详情按一次 CI 运行来排：阶段清单、批评者、门禁命令和真实退出码、拒绝次数、撤回证明和保留测试，以及分开的「机器已验证 / 仍需人看」。自报的 `claimedGreen` 不参与判定。
- **门禁与安全**：章程、风险档、受保护路径、工作流拒绝上限，以及路径守卫在线测试。试 `sed -i`、重定向、`git push --force` 时调用的是 `evaluateGuard`，命令不会被执行。
- **运行环境**：工作流路由、git worktree、`ports.json`、并发池。
- **调度与记忆**：例程和教训。可以填模拟时间，触发 `routines tick`。
- **项目配置**：阶段技能、领域技能，以及当前工单按路径命中的上下文。
- **规范与设计**：C#、C++、Java、Python 和 Web / WPF 技能，工程红线技能和可筛选的十二维评审清单，仓库 `.factory/routes.yml` 合并后的路由，团队经验的新增和导入，设计包里的验收、契约和参考图，以及对仓库或粘贴片段运行工程红线检查和 WPF 静态检查。
- 一键把演示工单 03、02、05、06 跑一遍。跑完后流水线列表里能同时看到进入评审、被拒绝和待批准。已经不在收件箱的工单不会被重置。

`merge` 没有旁路。自动合并在类型和运行器里都是 `false`。

界面在流水线之外还有三块：

- **发布与环境**：评审通过后可以发布到 `staging`。`production` 必须先填写人工批准人，再单独部署。部署会把构建 SHA 记成该环境的活跃版本，并对本机 `/health` 做真实探活。回滚切回上一个健康版本，并写入 `.factory-runner/releases/audit.jsonl`。发布不是合并。
- **可观测与 AIOps**：每个环境的健康、延迟和错误率，加上运行日志和告警。可以注入 500、分钱精度、CSV 格式、内存或超时，然后做根因分析。分析页上的「一键生成修复工单」要人再点一次，工单进入收件箱，不会自己跑，也不会合并。复盘可以写成 `memory/lessons.md` 里的一条防范规则。
- **模型与配置**：Base URL、模型名、Temperature 和启用开关。密钥只进 `.factory-runner/llm-config.json`（权限 600），界面只显示末四位。顶栏会写明当前是「离线演示模式」还是「真实 LLM 模式（模型名）」。每次调用记在 `.factory-runner/llm-traces.json`。

模型负责影响面、风险理由、修改建议、失败诊断、评审意见、根因和复盘。下面这些仍不交给模型：

- `judgeVerification` 只看记录下来的退出码
- `evaluateGuard` 拒绝受保护路径，包括 `sed -i` 和重定向
- 批评者是另一个进程；验证拒绝超过工作流上限停在 `needs-human`
- `requestMerge` 始终 `merged: false`
- 生产发布没有人工批准人就不能部署

## 配置一个 OpenAI 兼容模型

在界面的「模型与配置」里保存，或导出环境变量后再打开界面：

```bash
export FACTORY_LLM_ENABLED=true
export FACTORY_LLM_BASE_URL=https://api.openai.com/v1
export FACTORY_LLM_MODEL=gpt-4o-mini
export FACTORY_LLM_API_KEY=sk-...
export FACTORY_LLM_TEMPERATURE=0.2
./bin/factory ui
```

`BASE_URL` 指向服务根路径，程序会请求 `{BASE_URL}/chat/completions`。DeepSeek、通义千问兼容模式、硅基流动、Ollama 都用同一组变量，换 URL 和模型名即可。环境变量会盖过文件里的同名字段。密钥不要写进 git。

不设置 `FACTORY_LLM_API_KEY`，或关掉启用开关时，`./bin/factory ui`、`./bin/factory demo` 和 `npm test` 仍完全离线。离线模式会标明自己是演示推理，不会假装已经连上模型。

建议的离线体验：打开界面，点「一键演示」，到「发布与环境」把进入评审的工单发到预发再回滚，再到「可观测与 AIOps」注入「分钱精度异常」，做根因分析并生成修复工单。工单会出现在流水线的收件箱。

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
