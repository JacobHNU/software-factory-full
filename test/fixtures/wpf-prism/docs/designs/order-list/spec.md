---
target: wpf
api: contracts/api.yaml
schema: contracts/order.schema.json
sql:
  - contracts/orders.sql
images:
  - design.png
  - state-empty.png
prism_region: MainRegion
golden_examples:
  - Views/OrderListView
---

# 订单列表

## 业务目标

让业务员在主区域看到未结订单，并刷新列表。范围只包括这一页，不改计价。

## 范围

视图、ViewModel、模块登记。资源字典只引用，不新增键。

## 规则与边界

- 空列表要有空态，不留空白面板冒充加载完成。
- 金额沿用整数分，界面只显示契约给出的字段。

## API 与数据契约

`GET /orders` 返回订单数组。字段以 OpenAPI 和 JSON Schema 为准。

## 验收标准

- DL-1: 根节点打开 AutoWireViewModel，代码隐藏只有 InitializeComponent
- DL-2: 页面颜色和按钮样式都来自 UnionRes 目录
- DL-3: 空列表显示空态而不是空白
