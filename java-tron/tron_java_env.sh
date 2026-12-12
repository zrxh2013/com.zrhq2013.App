#!/bin/bash
# TRON 构建 Java 环境（等效 install_dependencies.sh 的环境脚本；本机 JDK8 由 mise 管理）
export JAVA_HOME="/root/.local/share/mise/installs/java/temurin-8.0.504+1"
export PATH="$JAVA_HOME/bin:$PATH"
echo "Java 环境已切换:"
echo "  JAVA_HOME=$JAVA_HOME"
java -version 2>&1 | head -1
