---
name: lang-csharp
description: C# 规范。SDK 风格用 dotnet；.NET Framework 4.7.2 用 MSBuild，默认语言版本是 C# 7.3。
globs:
  - "**/*.cs"
  - "**/*.csproj"
  - "**/*.xaml"
languages:
  - csharp
recommended_gates:
  - dotnet build --nologo
  - dotnet test --nologo
  - nuget restore
  - msbuild /p:Configuration=Release /t:Rebuild /m
  - vstest.console.exe
---

# C#

改 C# 时带上这份规范。`.xaml` 同时命中 WPF 技能。先看工程是 SDK 风格还是经典 .NET Framework。

## SDK 风格（net6 / net8+）

工程根节点是 `<Project Sdk="Microsoft.NET.Sdk">`，目标框架写成 `<TargetFramework>net8.0-windows</TargetFramework>`。依赖用 `PackageReference`。

- 可以打开可空引用。空值要写出来，不要用 `!` 压掉编译器。
- UI 线程上不要 `.Result` 或 `.Wait()`。
- 门禁是 `dotnet build --nologo` 和 `dotnet test --nologo`。

## .NET Framework 4.7.2

经典工程是 `<Project ToolsVersion="15.0">`，目标框架是 `<TargetFrameworkVersion>v4.7.2</TargetFrameworkVersion>`。没有显式 `<LangVersion>` 时，编译器按 C# 7.3。不要把可空引用、文件范围命名空间或 `record` 写进这种工程。

- NuGet 包写在 `packages.config`，`targetFramework="net472"`。不要和 SDK 风格的 `PackageReference` 混在同一个工程里。
- 绑定重定向放在 `App.config` 的 `assemblyBinding` / `bindingRedirect`。升级依赖时要一起改。
- 有 `packages.config` 或 `.sln` 时先 `nuget restore`，再 `msbuild <sln-or-csproj> /p:Configuration=Release /t:Rebuild /m`。
- 单元测试用 `vstest.console.exe`。工程若引用 NUnit 或 xUnit，改用 `nunit3-console` 或 `xunit.console`。
- 这些命令只在 Windows 上执行。Linux 和 macOS 上工厂会说明需要 Windows runner（`template/workflows/wpf-netfx472-windows.yml`），并继续跑跨平台的 `factory wpf-check`。

```bash
nuget restore Demo.sln
msbuild Demo.sln /p:Configuration=Release /t:Rebuild /m
vstest.console.exe bin\Release\*Tests.dll
```

退出码是结论。测试通过但构建失败，整次验证失败。
