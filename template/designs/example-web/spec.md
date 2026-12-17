---
target: web
api: contracts/api.yaml
schema: contracts/row.schema.json
images:
  - design.png
  - state-empty.png
---

# 示例 Web 页

## 业务目标

把列表页做成可验收的界面：有数据时展示行，没有数据时展示空态。

## 范围

只改这一页和它直接使用的组件。不改认证。

## 规则与边界

- 空列表显示空态，不显示残缺表头。
- 颜色使用设计令牌，不在页面里写新的十六进制色值。

## API 与数据契约

行数据见 `contracts/api.yaml` 和 `contracts/row.schema.json`。

## 验收标准

- DL-1: 无数据时能看到空态文案
- DL-2: 有数据时每行显示契约里的标题字段
