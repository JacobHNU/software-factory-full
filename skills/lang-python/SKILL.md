---
name: lang-python
description: Python 规范。项目元数据放 pyproject.toml，测试用 pytest，类型和风格用 pyright 或 mypy、ruff。
globs:
  - "**/*.py"
  - "pyproject.toml"
  - "**/pyproject.toml"
languages:
  - python
recommended_gates:
  - pytest
  - ruff check .
---

# Python

## 规则

- 依赖和工具配置放在 `pyproject.toml`。不要同时维护一套互相矛盾的 `requirements.txt` 和 `setup.cfg`，除非计划写明哪份是入口。
- 测试用 `pytest`。夹具要可重复，不依赖本机时区、家目录或网络。
- 对外函数补类型。`pyright` 或 `mypy` 二选一，写进门禁后再扩大范围。
- `ruff check` 负责风格和常见错误。格式问题不进计划正文。

## 门禁

```bash
pytest
ruff check .
```

类型检查命令用仓库已经配置的那一个：`pyright` 或 `mypy`。
