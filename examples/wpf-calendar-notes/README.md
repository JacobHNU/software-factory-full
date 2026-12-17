# 日历记事本

.NET Framework 4.7.2 的 WPF 示例：左边选日期，右边读写这一天的记事。样式来自 UnionRes，导航来自 Prism，插件生命周期来自 UIShell.OSGi。

## 构建（Windows）

```bat
nuget restore CalendarNotes.sln
msbuild CalendarNotes.sln /p:Configuration=Release /t:Rebuild /m
vstest.console.exe src\CalendarNotes.Tests\bin\Release\CalendarNotes.Tests.dll
```

生成的程序是 `src\CalendarNotes.Shell\bin\Release\CalendarNotes.Shell.exe`。同一目录里有 `CalendarNotes.Plugin.dll`、`UnionRes.dll`、`UIShell.OSGi.dll` 和 `Manifest.xml`。

## 工厂检查

```bash
factory wpf-catalog --repo . --out docs/ui/unionres-catalog.json
factory wpf-check --repo .
factory design-check --repo .
```

NuGet 包写在各工程的 `packages.config`，`targetFramework="net472"`。不要在这些经典工程里混用 SDK 风格的 `PackageReference`，也不要设置 `LangVersion`。

## 数据

`FileNoteRepository` 默认把记事写到 `%LocalAppData%\CalendarNotes\notes.json`。每条记事有 `Id`、`Date`（`yyyy-MM-dd`）、`Title`、`Content`、`UpdatedAt`。
