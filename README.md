# 🐒 dsh-go-caveman

> **0.1.1** 🛠️ 修复：状态条/面板的统计键用 `agent.id` 记账、却按 `sessionId` 读取，导致永远显示 0；现在统一用 `exec.agent.session.id`。

> 🪨 **出处**：[JuliusBrussee/caveman](https://github.com/JuliusBrussee/caveman) —— *"why many token when few do trick"*。
> 本插件按 DSH 的插件接口重写，**不是代理**，也没有复制它的 Go 实现；灵感、规则结构、两块石头的划分都来自它。

**让 agent 说少 🗣️、读少 📉。** 两块石头：

- 💬 **说少**：往系统提示加一段表达规则——先结论、一句一个意思、代码和报错原样、否定词不省、该长的地方（安全提醒、不可逆操作）长。
- 🗜️ **读少**：工具结果进上下文前折叠——保开头、保结尾、把散落在中间的错误行捞出来；**原文落盘** 🔁，模型用 `caveman_restore` 按需取回。

## ✨ 它怎么工作

```
bash 输出 400 行 📜
   ↓  fold（确定性，不调模型，零依赖）
开头 28 行 + 中间的错误行 + 结尾 12 行
   …[caveman 折叠 360 行 / 18.3k 字符；原文：caveman_restore("1cfb57fe")]…
   ↓
模型看到的是缩过的版本；要全文就调 caveman_restore 🔁
```

折叠只做三件事，都可预测：**保头尾 🎯、捞错误行 🚨、跳过不该折的 🚫**（`read`、恢复工具、短结果、已经折过的）。折叠出错就放行原文——它是优化，不是功能依赖。

## 📦 装

```sh
cp -r dsh-go-caveman "$DSH_HOME/dsh-go/plugins/dsh-go-caveman"
dsh plugin --profile web add "$DSH_HOME/dsh-go/plugins/dsh-go-caveman"
```

装完重启一次引擎（⚙️ 设置 → 引擎 → 重启引擎）。改 `lib/` 后同样要重启。

## 📱 在手机上

- 输入框上方一条 `🐒 省 90% · 1 次`：本次会话折叠了多少
- 点开面板 📊：折叠次数 / 省下的比例 / 取回次数 / 最近折叠的 5 条（工具名 + 折叠前后字符数）

## ⚙️ 配置

| 🔧 键 | 默认 | 说明 |
|---|---|---|
| `voice` | `true` | 是否注入表达规则 💬 |
| `fold` | `true` | 是否折叠工具输出 🗜️ |
| `thresholdChars` | `2400` | 超过多少字符才折 |
| `headLines` / `tailLines` | `28` / `12` | 保留的开头 / 结尾行数 |
| `maxKeptErrorLines` | `24` | 中间最多保留多少条错误行 🚨 |

## ⚠️ 和上游的差别（诚实说）

- 上游 5.0 的 **trim-2** 是一个 3.6 MB 本地模型 🧠，会读你的问题、只留相关行；这里是**确定性的行级折叠**，不读问题，收益比它小，但可预测、零依赖。
- 上游还有 Auto（挑模型）、Blocks、Browse 🌐，这些不做。
- 本机已有官方的 `dsh-spill-policy`（按 token 预算保留头尾 + 给恢复文件路径）。本插件与它互补：官方那个是「截断并给路径」，这里是「按行挑重点 + 一个 restore 工具」；两者同时开时，已经折过的结果不会被再折。
- 原文缓存在 `$DSH_HOME/cache/dsh-caveman/`，单条上限 5 MB；缓存随时可删 🧹。

## 📄 License

MIT。灵感与规则结构来自 Apache-2.0 的 [caveman](https://github.com/JuliusBrussee/caveman)。
