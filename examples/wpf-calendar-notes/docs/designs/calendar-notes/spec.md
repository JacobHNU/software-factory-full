---
target: wpf
images:
  - design.png
prism_region: MainRegion
golden_examples:
  - src/CalendarNotes.Plugin/Views/CalendarNotesView.xaml
---

# 日历记事本

## 业务目标

用户打开主窗口后，在 `MainRegion` 里按日期记录事情。日历决定当前日期，记事本只编辑这一天的标题和正文，并在切换日期时自动换上对应的记事。有记事的日期要能看见摘要，搜索可以跨日期找到标题或正文。

## 范围

包括日历区、记事本区、今天按钮、新建、保存、删除、搜索，以及 `INoteRepository` / `FileNoteRepository` 的本地 JSON。不包括账号、同步和提醒。

## 页面布局

窗口标题栏写「日历记事本」。内容区左右两张卡片，间距 16。

左卡「日历」宽 360：

- 说明文字：选择日期后，右侧打开这一天的记事。
- 「今天」按钮，样式 `Style.Button.Secondary`。
- `Calendar`，`SelectedDate` 与 `DisplayDate` 绑定当前日期，样式 `Style.Calendar`。
- 「有记事的日期」列表。每一行前面有 `Brush.NoteDot` 圆点，文字是 `yyyy-MM-dd · N 条`。点一行就把日历跳到那一天。

右卡「记事本」占满剩余宽度：

- 标题「记事本」和当前日期标签（`yyyy-MM-dd` 加星期）。
- 搜索框，占位说明是「搜索全部日期」，绑定 `SearchText`。
- 状态行：这一天的条数，或跨日期匹配条数，或空态文案。
- 记事列表，显示标题、日期、更新时间。空标题显示「（无标题）」。
- 标题单行框、正文多行框。
- 右下角三个按钮：新建（`Style.Button.Primary`）、保存（`Style.Button.Secondary`）、删除（`Style.Button.Danger`）。

颜色、字体、按钮、输入框、日历、列表和卡片全部使用 UnionRes 的 `StaticResource` 或 `DynamicResource`。页面里不写色值。

## 交互状态

- 默认：选中今天。今天没有记事时，状态行是「yyyy-MM-dd 还没有记事」，编辑区为空，删除和保存不改变数据。
- 选中有记事的日期：列表只显示这一天，按更新时间从新到旧。点一条，标题和正文进编辑区。
- 切换日期：清空搜索，丢掉未保存的编辑内容，加载新日期的记事。
- 搜索：忽略大小写，匹配任意日期的标题或正文。清空或只输入空白后，回到当前日期的列表。
- 新建：在当前日期追加一条「新建记事」，立刻写入仓库并选中它。
- 保存：把编辑区写回选中记事，更新 `UpdatedAt`，再次从仓库读出仍是这条。
- 删除：删掉选中记事并写回仓库。没有选中时不报错。
- 有记事的日期摘要始终按全部记事统计，不随搜索缩小。

## 规则与边界

- 视图是 `UserControl`，根节点 `prism:ViewModelLocator.AutoWireViewModel="True"`。代码隐藏只有 `InitializeComponent()`。
- `CalendarNotesViewModel` 继承 `BindableBase`，命令是 `DelegateCommand`，属性经 `SetProperty`。
- `CalendarNotesModule.RegisterTypes` 调用 `RegisterForNavigation<CalendarNotesView>()`，壳层把它导航到 `MainRegion`。
- `Manifest.xml` 声明 Bundle、Activator、Runtime 程序集，以及指向 `CalendarNotesView` 的 Extension 和 ExtensionPoint。
- `CalendarNotesActivator.Start` 只向 `IBundleContext` 注册 `INoteRepository`，不 new 视图。
- 日期键是 `yyyy-MM-dd`。缺文件、空文件、损坏的 JSON 都当成空列表。`SaveAll(null)` 抛出 `ArgumentNullException`。
- 工程目标是 `v4.7.2`，不声明 `LangVersion`，源码保持 C# 7.3。

## 数据契约

记事 JSON 数组，字段如下：

- `Id`：字符串，保存时必须非空白。
- `Date`：`yyyy-MM-dd`。
- `Title`：字符串，允许空白。
- `Content`：字符串，保留换行。
- `UpdatedAt`：`yyyy-MM-dd HH:mm:ss`。

默认文件是 `%LocalAppData%\CalendarNotes\notes.json`。测试注入别的路径。

## 验收标准

- CN-1: 根节点打开 AutoWireViewModel，代码隐藏只有 InitializeComponent，模块把 CalendarNotesView 登记到 MainRegion
- CN-2: 页面颜色、按钮、输入框、日历和卡片都引用 UnionRes 目录中的键，factory wpf-check 没有错误
- CN-3: 切换日期只加载该日期的记事，今天按钮回到今天并清空搜索
- CN-4: 新建、保存、删除经过 INoteRepository 写回后，重新打开同一路径仍能看到结果
- CN-5: 搜索按标题和正文跨日期过滤，空白搜索回到当前日期；空文件和损坏 JSON 显示为空
- CN-6: Manifest.xml 的 Activator 实现 IBundleActivator，Extension 指向真实的 CalendarNotesView
