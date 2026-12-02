'use strict';

const { spawnSync } = require('child_process');

/**
 * 探测某个命令是否存在，并返回版本字符串
 */
function probe(cmd, args) {
  try {
    const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 5000 });
    if (r.error || r.status !== 0) return null;
    return (r.stdout || r.stderr || '').trim().split('\n')[0].trim();
  } catch {
    return null;
  }
}

const DEFINITIONS = [
  {
    id: 'python',
    label: 'Python',
    filename: 'main.py',
    monacoLang: 'python',
    probeCmd: ['python3', ['--version']],
    build: null,
    run: (dir) => ({ cmd: 'python3', args: ['main.py'], cwd: dir }),
    sample: [
      'import sys, time',
      '',
      'print("Hello from Python!")',
      'name = input("请输入你的名字：")',
      'print(f"你好，{name}！")',
      'squares = [x * x for x in range(5)]',
      'print("平方数:", squares)',
      'print("Python 版本:", sys.version.split()[0])',
    ].join('\n'),
  },
  {
    id: 'node',
    label: 'Node.js (JavaScript)',
    filename: 'main.js',
    monacoLang: 'javascript',
    probeCmd: ['node', ['--version']],
    build: null,
    run: (dir) => ({ cmd: 'node', args: ['main.js'], cwd: dir }),
    sample: [
      "const readline = require('readline');",
      'const rl = readline.createInterface({ input: process.stdin });',
      '',
      "console.log('Hello from Node.js', process.version);",
      "rl.question('请输入你的名字：', (name) => {",
      "  console.log(`你好，${name}！`);",
      "  console.log('平方数:', Array.from({ length: 5 }, (_, i) => i * i));",
      '  rl.close();',
      '});',
    ].join('\n'),
  },
  {
    id: 'bash',
    label: 'Shell (Bash)',
    filename: 'main.sh',
    monacoLang: 'shell',
    probeCmd: ['bash', ['--version']],
    build: null,
    run: (dir) => ({ cmd: 'bash', args: ['main.sh'], cwd: dir }),
    sample: [
      '#!/usr/bin/env bash',
      'echo "Hello from Bash $BASH_VERSION"',
      'read -p "请输入你的名字：" name',
      'echo "你好，$name！"',
      'for i in 0 1 2 3 4; do',
      '  echo -n "$((i * i)) "',
      'done',
      'echo',
    ].join('\n'),
  },
  {
    id: 'c',
    label: 'C',
    filename: 'main.c',
    monacoLang: 'c',
    probeCmd: ['gcc', ['--version']],
    build: (dir) => ({
      cmd: 'gcc',
      args: ['-O2', '-Wall', '-o', 'main', 'main.c'],
      cwd: dir,
    }),
    run: (dir) => ({ cmd: './main', args: [], cwd: dir }),
    sample: [
      '#include <stdio.h>',
      '',
      'int main(void) {',
      '    char name[128];',
      '    printf("Hello from C (gcc)!\\n");',
      '    printf("请输入你的名字：");',
      '    if (fgets(name, sizeof(name), stdin)) {',
      '        printf("你好，%s", name);',
      '    }',
      '    for (int i = 0; i < 5; i++) printf("%d ", i * i);',
      '    printf("\\n");',
      '    return 0;',
      '}',
    ].join('\n'),
  },
  {
    id: 'cpp',
    label: 'C++',
    filename: 'main.cpp',
    monacoLang: 'cpp',
    probeCmd: ['g++', ['--version']],
    build: (dir) => ({
      cmd: 'g++',
      args: ['-O2', '-Wall', '-std=c++17', '-o', 'main', 'main.cpp'],
      cwd: dir,
    }),
    run: (dir) => ({ cmd: './main', args: [], cwd: dir }),
    sample: [
      '#include <iostream>',
      '#include <string>',
      'using namespace std;',
      '',
      'int main() {',
      '    cout << "Hello from C++ (g++)!" << endl;',
      '    cout << "请输入你的名字：";',
      '    string name;',
      '    getline(cin, name);',
      '    cout << "你好，" << name << "！" << endl;',
      '    for (int i = 0; i < 5; ++i) cout << i * i << " ";',
      '    cout << endl;',
      '    return 0;',
      '}',
    ].join('\n'),
  },
];

// 启动时探测一次运行时
for (const rt of DEFINITIONS) {
  const [cmd, args] = rt.probeCmd;
  rt.version = probe(cmd, args);
  rt.available = Boolean(rt.version);
}

function getRuntime(id) {
  return DEFINITIONS.find((r) => r.id === id) || null;
}

module.exports = { DEFINITIONS, getRuntime };
