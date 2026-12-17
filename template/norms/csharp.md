# C# 规范模板

把工厂技能 `skills/lang-csharp/SKILL.md` 当作团队基线。仓库若要收紧，在 `.claude/skills/lang-csharp/SKILL.md` 放一份同名技能，工厂会优先读它。

- 可空引用保持打开。
- UI 线程不阻塞在 `.Result` / `.Wait()`。
- 门禁至少包含 `dotnet build` 和 `dotnet test`。
- 页面 XAML 另见 WPF / UnionRes 规范，不在 C# 文件里写颜色。
