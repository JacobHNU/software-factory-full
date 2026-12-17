# C++ 规范模板

基线是 `skills/lang-cpp/SKILL.md`。

- 所有权放在类型里，业务分支不配对 `new` / `delete`。
- `CMakeLists.txt` 用目标，不用全局包含路径。
- 门禁：`cmake -S . -B build`、`cmake --build build`、`ctest`。
- 格式用 `clang-format`，告警用 `clang-tidy`。
