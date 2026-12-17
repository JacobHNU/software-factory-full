# Java 规范模板

基线是 `skills/lang-java/SKILL.md`。

- 只保留 Maven 或 Gradle 一个入口。有 `gradlew` 就用包装器。
- 测试用 JUnit，由 `mvn -B test` 或 `./gradlew test` 执行。
- 依赖版本写在构建文件里，锁文件变化要出现在计划中。
