# Calendar Notes（.NET Framework 4.7.2）

这是一个 WPF 日历记事本示例。工程是经典 MSBuild，目标框架 `v4.7.2`，语言版本不单独声明，按 C# 7.3 写。页面用 Prism，颜色和控件样式只用 UnionRes 的 `x:Key`，插件用 `UIShell.OSGi` 的 Bundle 清单和 `IBundleActivator`。

## 工程

- `CalendarNotes.sln`
- `src/UIShell.OSGi`：`IBundleActivator`、`IBundleContext`、`BundleRuntime`
- `src/UnionRes`：`Themes/UnionRes.xaml`
- `src/CalendarNotes.Plugin`：`Manifest.xml`、`CalendarNotesActivator`、`CalendarNotesModule`、`CalendarNotesView`、`CalendarNotesViewModel`、`INoteRepository`、`FileNoteRepository`
- `src/CalendarNotes.Shell`：Prism + OSGi 宿主，输出 `CalendarNotes.Shell.exe`
- `src/CalendarNotes.Tests`：MSTest

## 命令

在 Windows 上，于本目录执行：

```bat
nuget restore CalendarNotes.sln
msbuild CalendarNotes.sln /p:Configuration=Release /t:Rebuild /m
vstest.console.exe src\CalendarNotes.Tests\bin\Release\CalendarNotes.Tests.dll
```

在装有本工厂 CLI 的机器上：

```bash
factory init --repo .
factory wpf-catalog --repo . --out docs/ui/unionres-catalog.json
factory wpf-check --repo .
factory design-check --repo .
```

`nuget`、`msbuild`、`vstest.console.exe` 只在 Windows runner 上执行。`factory wpf-check` 在 Linux 上也能跑，它不代替 MSBuild。

## 约定

- 视图根节点设置 `prism:ViewModelLocator.AutoWireViewModel="True"`。
- `.xaml.cs` 只保留构造函数和 `InitializeComponent()`。
- ViewModel 继承 `BindableBase`，属性用 `SetProperty`，命令用 `DelegateCommand`。
- 页面不写 `#RGB`、`#RRGGBB`、`#AARRGGBB`。资源键来自 `docs/ui/unionres-catalog.json`。
- `Manifest.xml` 复制到输出目录。`Start` 只注册 `INoteRepository`，不创建视图。
- 记事通过 `INoteRepository` 持久化。测试使用临时文件或内存实现，不写用户的 LocalAppData。
