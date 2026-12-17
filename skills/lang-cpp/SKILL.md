---
name: lang-cpp
description: C++ 规范。所有权写在类型里，CMake 目标显式，格式和静态检查进门禁。
globs:
  - "**/*.{cpp,cc,cxx,c,h,hpp}"
  - "CMakeLists.txt"
  - "**/CMakeLists.txt"
languages:
  - cpp
recommended_gates:
  - cmake -S . -B build
  - cmake --build build
  - ctest --test-dir build --output-on-failure
---

# C++

## 规则

- 资源放在对象里。新代码用 RAII，不把裸 `new` / `delete` 散落在业务分支。
- 头文件自洽，能单独包含。不要依赖包含顺序。
- CMake 目标写明 `target_include_directories` 和 `target_link_libraries`。不要靠全局 `include_directories`。
- 格式交给 `clang-format`，能自动看的告警交给 `clang-tidy`。不要在评审里争论空格。

## 门禁

```bash
cmake -S . -B build
cmake --build build
ctest --test-dir build --output-on-failure
```

`clang-format --dry-run --Werror` 和 `clang-tidy` 可以作为非必须门禁先挂上，红了再改成必须。
