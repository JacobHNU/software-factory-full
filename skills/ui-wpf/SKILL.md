---
name: ui-wpf
description: WPF 页面用 Prism 与 UnionRes。插件仓库再加 UIShell.OSGi：Manifest.xml 声明 Bundle，视图不写进 Activator。
globs:
  - "**/*.xaml"
  - "**/*.xaml.cs"
  - "**/*ViewModel.cs"
  - "**/Manifest.xml"
languages:
  - csharp
  - wpf
recommended_gates:
  - factory wpf-check --repo .
---

# WPF（Prism + UnionRes + UIShell.OSGi）

新页面先找一个 Golden Example，再按同一套 Prism 约定写。用了 `UIShell.OSGi.dll` 的插件再补一份 `Manifest.xml`。静态检查可以在 Linux、macOS、Windows 上跑，不启动 Windows 界面。没有引用 `UIShell.OSGi` 的纯 Prism 仓库不会跑插件清单检查。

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

## UIShell.OSGi

插件是一个 Bundle。清单、激活器和页面分开。

- `Manifest.xml` 的根是 `Bundle`，带 `SymbolicName` 和 `Version`（如 `1.0.0.0`）。
- `Activator` 的 `Type` 指向实现了 `IBundleActivator` 的类，并提供 `Start(IBundleContext)` 和 `Stop(IBundleContext)`。
- `Runtime` / `Assembly` 的 `Path` 指向插件 dll。工程文件用 `<Reference Include="UIShell.OSGi"><HintPath>...\UIShell.OSGi.dll</HintPath></Reference>`，不要只在代码里 `using` 却不引用。
- `Extension Point="..."` 登记页面或导航项，`Class` / `ClassName` 必须是仓库里真实存在的视图。本地扩展点写成 `ExtensionPoint Path="..."`。壳层扩展点（名称里带 `.`，例如 `UIShell.WpfShell.Navigation`）可以来自宿主。
- `Start` 里用 `context.AddService` 注册服务，别处用 `context.GetFirstOrDefaultService` 取服务。不要在 `Start` / `Stop` 里 `new` 视图或调用 `InitializeComponent`。视图仍由 Prism 和扩展点创建。

```xml
<Bundle xmlns="urn:uiosp-bundle-manifest-2.0" Name="Orders" SymbolicName="Demo.Orders" Version="1.0.0.0">
  <Activator Type="Demo.Plugins.Orders.OrdersActivator" Policy="Immediate"/>
  <Runtime>
    <Assembly Path="Orders.dll" Share="false"/>
  </Runtime>
  <Extension Point="UIShell.WpfShell.Navigation">
    <NavigationItem ClassName="Demo.Views.OrderListView"/>
  </Extension>
</Bundle>
```

```csharp
using UIShell.OSGi;

public class OrdersActivator : IBundleActivator
{
    public void Start(IBundleContext context)
    {
        context.AddService(typeof(IOrderQuery), new OrderQuery());
    }

    public void Stop(IBundleContext context)
    {
    }
}
```

宿主用 `BundleRuntime` 启动容器。页面工程不写启动代码。

## 验证

```bash
factory wpf-catalog --repo .
factory wpf-check --repo .
```

`wpf-check` 打印 `FACTORY_GATES` 行，退出码 0 才算过。它抓硬编码颜色、目录里没有的资源键、代码隐藏里的业务逻辑、Prism 约定。仓库若引用了 `UIShell.OSGi`（csproj 的 `Reference`、`using UIShell.OSGi`，或 Bundle 形态的 `Manifest.xml`），再检查清单是否是合法 XML、符号名和版本、激活器类是否存在、`Start` / `Stop` 是否成对，以及扩展点和视图类是否对得上。

真机画面用 Windows Runner 加 FlaUI 或 WinAppDriver。那一步不在这个静态门禁里，计划的 `humanChecks` 要写明还要看哪张设计图。
