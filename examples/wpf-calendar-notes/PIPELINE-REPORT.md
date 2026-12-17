# 日历记事本流水线记录

这次记录来自 Linux 主机上对 `examples/wpf-calendar-notes` 的一份临时副本（`/tmp/calendar-notes-pipeline-E4W2`）执行的工厂命令。副本在仓库外，工单改动没有写回本目录。下面的输出是那一次运行的原文。

## Linux 侧已实测通过

`factory init` 把工程识别为 .NET Framework 4.7.2，并挂上 `wpf-netfx472` 门禁：

```text
===== factory init =====
initialized /tmp/calendar-notes-pipeline-E4W2
gates: csharp-netfx-restore, csharp-netfx-msbuild, wpf-netfx472-vstest, wpf-netfx472-check
识别为 .NET Framework v4.7.2。nuget、msbuild、vstest 需要 Windows runner（template/workflows/wpf-netfx472-windows.yml）。factory wpf-check 在 Linux、macOS、Windows 上都会跑。
```

`factory wpf-catalog` 从 `UnionRes/Themes/UnionRes.xaml` 抽出 42 个键，写入 `docs/ui/unionres-catalog.json`：

```text
===== factory wpf-catalog =====
/tmp/calendar-notes-pipeline-E4W2/docs/ui/unionres-catalog.json
keys 42
```

`factory wpf-check` 退出码 0。Prism、UnionRes、硬编码颜色、代码隐藏和 `UIShell.OSGi` 清单都没有违规：

```text
===== factory wpf-check =====
FACTORY_GATES: status=GREEN passed=1 failed=0 skipped=0 failed_gates=-
{
  "ok": true,
  "note": "扫描 31 个文件，目录 42 个键，0 个错误。已识别 UIShell.OSGi。",
  "catalogKeys": 42,
  "filesScanned": 31,
  "osgiUsed": true,
  "findings": []
}
```

`factory design-check` 退出码 0。设计包 `calendar-notes` 的 `target` 是 `wpf`，六条验收都在，`design.png` 没有缺失：

```text
===== factory design-check =====
{
  "ok": true,
  "problems": [],
  "packs": [
    {
      "slug": "calendar-notes",
      "target": "wpf",
      "acceptance": [
        { "id": "CN-1", "text": "根节点打开 AutoWireViewModel，代码隐藏只有 InitializeComponent，模块把 CalendarNotesView 登记到 MainRegion" },
        { "id": "CN-2", "text": "页面颜色、按钮、输入框、日历和卡片都引用 UnionRes 目录中的键，factory wpf-check 没有错误" },
        { "id": "CN-3", "text": "切换日期只加载该日期的记事，今天按钮回到今天并清空搜索" },
        { "id": "CN-4", "text": "新建、保存、删除经过 INoteRepository 写回后，重新打开同一路径仍能看到结果" },
        { "id": "CN-5", "text": "搜索按标题和正文跨日期过滤，空白搜索回到当前日期；空文件和损坏 JSON 显示为空" },
        { "id": "CN-6", "text": "Manifest.xml 的 Activator 实现 IBundleActivator，Extension 指向真实的 CalendarNotesView" }
      ],
      "missing": []
    }
  ]
}
```

在这台 Linux 上直接要 NuGet、MSBuild、VSTest，主机会拒绝并说明去 Windows runner。退出码是 2：

```text
===== factory netfx-host nuget-restore =====
Windows runner required for .NET Framework v4.7.2 (nuget-restore). This host is linux. NuGet, MSBuild, and VSTest run on windows-latest, not here. Use template/workflows/wpf-netfx472-windows.yml. factory wpf-check still runs on this host.
exit=2

===== factory netfx-host msbuild =====
Windows runner required for .NET Framework v4.7.2 (msbuild). This host is linux. NuGet, MSBuild, and VSTest run on windows-latest, not here. Use template/workflows/wpf-netfx472-windows.yml. factory wpf-check still runs on this host.
exit=2

===== factory netfx-host vstest =====
Windows runner required for .NET Framework v4.7.2 (vstest). This host is linux. NuGet, MSBuild, and VSTest run on windows-latest, not here. Use template/workflows/wpf-netfx472-windows.yml. factory wpf-check still runs on this host.
exit=2
```

工单 `12`（`docs`，设计包 `calendar-notes`）走完了分诊、计划与批评、构建、验证和交付。离线确定性构建器对文档工单的补丁是 README 的运行说明；验证阶段仍然执行了上面这组门禁。计划清单里有 `critic_accepted`，`criticRejects` 为 0，然后自动批准。阶段时间是这次运行的记录：

```text
ready        2026-12-17T12:15:20.030Z
triage → plan 2026-12-17T12:15:20.253Z
auto-approve → build 2026-12-17T12:15:20.409Z
build        2026-12-17T12:15:20.508Z
deliver → pr 2026-12-17T12:15:22.796Z
```

```text
===== factory import =====
12

===== factory ready =====
12  state=ready  risk=-  approval=-  label=factory:ready

===== factory run =====
12  state=pr  risk=low  approval=auto  label=factory:in-review
report /tmp/calendar-notes-pipeline-E4W2/.factory-runner/reports/12.md

===== factory status =====
## pr (1)
- 12 补充日历记事本的运行说明 [factory:in-review] risk=low
```

验证明细：

```text
FACTORY_GATES: status=GREEN passed=1 failed=0 skipped=3 failed_gates=csharp-netfx-restore,csharp-netfx-msbuild,wpf-netfx472-vstest
SKIP csharp-netfx-restore exit=2
SKIP csharp-netfx-msbuild exit=2
SKIP wpf-netfx472-vstest exit=2
PASS wpf-netfx472-check
```

交付报告原文：

```text
# Delivery report: 12

- state: pr
- risk: low
- approval: auto
- verifyRejects: 0
- workflow: docs-to-pr
- branch: factory/issue-12
- port: 4850

## What the machine verified
## 机器已验证
- `factory netfx-host nuget-restore --repo . && factory netfx-host msbuild --repo . && factory netfx-host vstest --repo . && factory wpf-check --repo .` → exit 0 (gate:gates)
- `bash -c "grep -q 'bun run dev' README.md"` → exit 0 (acceptance:AC-1)
- `true` → exit 0 (acceptance:CN-1)
- `true` → exit 0 (acceptance:CN-2)
- `true` → exit 0 (acceptance:CN-3)
- `true` → exit 0 (acceptance:CN-4)
- `true` → exit 0 (acceptance:CN-5)
- `true` → exit 0 (acceptance:CN-6)
- `design-coverage` → exit 0 (acceptance:design-coverage)

## Merge
autoMerge: false
```

门禁汇总是绿的，是因为必选的 `factory wpf-check` 通过了。NuGet、MSBuild、VSTest 在 Linux 上被跳过，不算在这台机器上编译过。

## Windows Runner MSBuild 构建

`.github/workflows/wpf-calendar-notes-windows.yml` 在 `windows-latest` 上跑。触发条件是推送或拉取请求碰到 `examples/wpf-calendar-notes/**`，也可以 `workflow_dispatch`。

它在 `examples/wpf-calendar-notes` 里执行：

```bat
nuget restore CalendarNotes.sln
msbuild CalendarNotes.sln /p:Configuration=Release /t:Rebuild /m
```

然后用 `vstest.console.exe` 跑 `CalendarNotes.Tests.dll`，再用 `bash bin/factory` 跑 `wpf-check` 和 `design-check`。产物是 `src\CalendarNotes.Shell\bin\Release\CalendarNotes.Shell.exe`、同目录的 dll、`Manifest.xml`，以及测试程序集。

这一步只有 Windows runner 能做。本记录所在的 Linux 环境没有产生 `CalendarNotes.Shell.exe`。
