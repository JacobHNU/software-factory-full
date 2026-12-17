---
name: lang-csharp
description: C# 规范。可空引用、异步不阻塞 UI 线程、金额和标识不用浮点凑合。
globs:
  - "**/*.cs"
  - "**/*.csproj"
  - "**/*.xaml"
languages:
  - csharp
recommended_gates:
  - dotnet build --nologo
  - dotnet test --nologo
---

# C#

改 C# 时带上这份规范。`.xaml` 同时命中 WPF 技能。

## 规则

- 打开可空引用。引用类型的空值要写出来，不要用 `!` 压掉编译器。
- UI 线程上不要 `.Result` 或 `.Wait()`。库代码返回 `Task`，调用方决定何时等待。
- 公开 API 用精确类型，不要把 `object` 或无约束的 `dynamic` 当作跨层协议。
- 工程文件保持 SDK 风格。能用 `dotnet build` / `dotnet test` 证明的，不要只靠 IDE 的绿色图标。

## 门禁

```bash
dotnet build --nologo
dotnet test --nologo
```

退出码是结论。测试通过但构建失败，整次验证失败。
