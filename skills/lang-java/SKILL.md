---
name: lang-java
description: Java 规范。构建入口只留 Maven 或 Gradle 一个，测试用 JUnit，依赖版本写进构建文件。
globs:
  - "**/*.java"
  - "pom.xml"
  - "**/pom.xml"
  - "build.gradle*"
  - "**/build.gradle*"
languages:
  - java
recommended_gates:
  - mvn -B test
  - ./gradlew test
---

# Java

## 规则

- 一个仓库只选 Maven 或 Gradle。有 `gradlew` 时跑包装器，不跑机器上碰巧装的 Gradle。
- 测试用 JUnit。断言看行为，不把 `System.out` 当检查。
- 空值用明确的类型或注释约定，不要用空指针当控制流。
- 依赖版本写在构建文件里。锁文件或校验和变化要出现在计划的文件列表里。

## 门禁

有 `pom.xml` 时：

```bash
mvn -B test
```

有 Gradle 时：

```bash
./gradlew test
```

没有包装器才用 `gradle test`。
