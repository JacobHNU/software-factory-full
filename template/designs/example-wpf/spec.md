---
target: wpf
api: contracts/api.yaml
images:
  - design.png
prism_region: MainRegion
golden_examples:
  - Views/OrderListView
---

# 示例 WPF 页

## 业务目标

在 Prism 区域里放一个只读列表，视觉全部来自 UnionRes。

## 范围

新增视图、ViewModel 和模块登记。不改资源字典里的键名。

## 规则与边界

- 代码隐藏只有 `InitializeComponent()`。
- 页面不写 `#RGB` / `#RRGGBB` / `#AARRGGBB`。
- 命令用 `DelegateCommand`，属性用 `SetProperty`。

## API 与数据契约

见同目录契约。没有契约字段的列不要自己编。

## 验收标准

- DL-1: 根节点打开 AutoWireViewModel
- DL-2: 颜色和按钮样式都引用目录中的资源键
- DL-3: factory wpf-check 对这一页没有错误
