#!/bin/bash
# 跑纯 Java 逻辑单测（SseParser / Format / MarkdownParser），不依赖 Android SDK / Gradle / 外部库。
# 用法：bash clients/android/verify/run_logic_tests.sh
set -euo pipefail
cd "$(dirname "$0")/.."

JAVA_HOME_DEFAULT="/vol1/@appshare/fn-deepseek-harness/pcr532-build/android-build/jdk17"
JAVA_HOME="${JAVA_HOME:-$JAVA_HOME_DEFAULT}"
if [ -x "$JAVA_HOME/bin/javac" ]; then
  JAVAC="$JAVA_HOME/bin/javac"
  JAVA="$JAVA_HOME/bin/java"
elif command -v javac >/dev/null 2>&1; then
  JAVAC="javac"
  JAVA="java"
else
  echo "找不到 javac：设置 JAVA_HOME 或安装 JDK 17" >&2
  exit 1
fi

OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
"$JAVAC" -encoding UTF-8 -d "$OUT" \
  app/src/main/java/com/moosdesk/cs/SseParser.java \
  app/src/main/java/com/moosdesk/cs/Format.java \
  app/src/main/java/com/moosdesk/cs/MarkdownParser.java \
  verify/LogicTest.java
"$JAVA" -cp "$OUT" com.moosdesk.cs.LogicTest
