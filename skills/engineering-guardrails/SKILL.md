---
name: engineering-guardrails
description: 架构解耦、模式选择、测试纪律和 AI 编程控制。计划先行、最小改动、单一事实来源、类型先行、错误显式、纯核与副作用壳。
globs:
  - "**/*.{ts,tsx,js,jsx,mjs,cjs,cs,py,java,cpp,cc,cxx,c,h,hpp}"
languages:
  - typescript
  - javascript
  - csharp
  - python
  - java
  - cpp
recommended_gates:
  - factory guardrails-check --repo .
---

# 工程红线

源码没有命中更具体的语言或领域技能时，才读这份。仓库 `.factory/routes.yml` 点名 `engineering-guardrails` 时，按仓库的 glob 加载。契约、数据、并发、安全和可观测性在 `security-and-reliability`。120 条评审项在 `template/checklists/engineering-review.json`，不整份塞进上下文。

## 架构（维度 1）

- 一个模块一个变化理由。计划写清它不负责什么。
- 依赖从参数传入。核心不直接 new 数据库、时钟或 HTTP 客户端。
- 依赖指向领域核心。界面、框架和存储留在外层。
- 组合接行为。继承只用于真正的「是一种」。
- 入口做防御性检查。主路径用提前返回，不堆嵌套。

## 模式（维度 2）

先写出变化点，再选一个模式。没有变化点就不要上模式。

- 可替换算法用 Strategy。创建物需要隐藏时用 Factory。
- 状态转移写成表或状态对象，非法转移要失败。
- 一对多用 Observer。发布者和订阅者不该互相引用时用 Pub/Sub。
- 外部类型用 Adapter 挡住。要叠加的行为用 Decorator。
- 处理者可以各自放手时用 Chain of Responsibility。子系统给一个 Facade。
- 骨架固定、少数步骤可变时用 Template Method。

## 测试（维度 9）

- 验收先写成可执行命令，再写实现。撤回修复后这条命令要变红。
- 单元测试覆盖空、零、最大和差一。集成测试只跨真正的边界。
- 只模拟时钟、网络和数据库。不模拟被测函数自己。
- 类型检查是门禁。契约、模糊和压测按风险选，不默认全上。

## 交付（维度 11）

- 一次提交一件事。锁文件和依赖声明一起提交。
- 版本按 SemVer。未完成的行为放在特性开关后，并写明谁来删。
- 发布、回滚和基础设施变更写在计划里。门禁不代替这些人工决定。

## AI 编程（维度 12）

- 先计划：要改的文件、验收命令、不做什么。
- 上下文只带当前阶段和命中的技能。
- 最小 diff。同一规则只写在一处。
- 类型和契约先于实现。
- `catch` 里要记录、转换或重新抛出。空 `catch` 和 `except: pass` 会被 `factory guardrails-check` 阻断。
- 纯计算不碰 IO。副作用留在壳上。
- 一步一个可验证的增量。项目规则写进技能、清单或门禁，不靠聊天记录。

## 门禁

```bash
factory guardrails-check --repo .
```

`review-check` 是同一条命令。退出码 0 并打印 `FACTORY_GATES: status=GREEN` 才算过。阻断项是空捕获、硬编码密钥、把值拼进 SQL 语句。`debugger`、`eval` 和看不出超时的外部调用只警告，不把退出码打红。
