---
name: ui-wpf
description: WPF Prism 与 UnionRes。视图只留 InitializeComponent，资源键必须来自目录，十六进制颜色不进页面。
globs:
  - "**/*.xaml"
  - "**/*.xaml.cs"
  - "**/*ViewModel.cs"
languages:
  - csharp
  - wpf
recommended_gates:
  - factory wpf-check --repo .
---

# WPF（Prism + UnionRes）

新页面先找一个 Golden Example，再按同一套 Prism 约定写。静态检查可以在 Linux、macOS、Windows 上跑，不启动 Windows 界面。

## 视图和代码隐藏

- 页面是 `UserControl` 或 `Window`，根节点设置 `prism:ViewModelLocator.AutoWireViewModel="True"`。
- `.xaml.cs` 只保留构造函数和 `InitializeComponent()`。不写点击处理，不在代码隐藏里算业务。`App.xaml.cs` 里的 Prism 启动代码不按页面代码隐藏计。
- 视图在模块里登记：`IModule.RegisterTypes` 中 `RegisterForNavigation<该视图>()`。

## ViewModel

- 继承 `BindableBase`（或实现 `INotifyPropertyChanged`）。属性赋值用 `SetProperty`。
- 命令用 `DelegateCommand` / `ICommand`，不要在视图里绑普通方法。
- 区域导航用 `IRegionManager`，进入和离开用 `INavigationAware`。
- 对话框走 `IDialogService`。跨模块通知走 `IEventAggregator`。

## UnionRes

- 颜色、画刷、样式、模板的 `x:Key` 来自资源字典目录，页面使用 `{StaticResource ...}` 或 `{DynamicResource ...}`。
- 页面 XAML 里不写 `#RGB`、`#RRGGBB`、`#AARRGGBB`。键必须能在 `unionres-catalog.json` 里找到。
- 目录由 `factory wpf-catalog` 从 `ResourceDictionary`（以及 `UnionRes/`、`Themes/`、`Resources/`）抽出，记录键名、类型、`TargetType` 和源文件。

## 验证

```bash
factory wpf-catalog --repo .
factory wpf-check --repo .
```

`wpf-check` 打印 `FACTORY_GATES` 行，退出码 0 才算过。它抓四类问题：硬编码颜色、目录里没有的资源键、代码隐藏里的业务逻辑、Prism 约定（基类、命令、自动关联、模块登记提示）。

真机画面用 Windows Runner 加 FlaUI 或 WinAppDriver。那一步不在这个静态门禁里，计划的 `humanChecks` 要写明还要看哪张设计图。
