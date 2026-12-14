# dshx-agora-council — 枢机 · DeepSeek Harness 原生多模型博弈插件

将 [枢机 (Agora Council)](https://github.com/callaumyan-design/agora-council) 完整改造为 **DeepSeek Harness (`dsh`) 原生 Cordis 插件**：无需独立桌面应用、无需额外运行端口、无需重复配置 API Key 或订阅 CLI，直接复用你在 DeepSeek Harness 中已配置的全部模型。

---

## 核心能力

- **零独立进程、零重复配置**：通过 `ctx.llm.listProviders()` / `ctx.llm.stream()` 直接调用 DSH 已配置的所有模型（DeepSeek、Qwen、OpenAI、Claude、Gemini、CommandCode、Local Studio、Antigravity ACP 等）；支持异构多模型组队，也支持单模型多视角分身。
- **完整五阶段结构化博弈引擎**：
  1. **独立盲评立论**：自动按议题领域与模型特长分配互不重叠的认知透镜（8 大立场，也可手动指定），并行独立作答消除锚定偏见。
  2. **留一法匿名交叉质询**：按会话 SHA-256 确定性洗牌为匿名代号，且**隐藏每位 AI 自己的方案**（只评其他外部方案，算法层同步剔除自评），彻底消除自恋偏见，进行四维量化打分（逻辑 30% / 可行性 30% / 风控 25% / 洞察 15%）与盲点挑刺。
  3. **多轮交锋修正**：各席位直面批评，执行 `DEFEND / INTEGRATE / PIVOT` 并输出修正版建议（支持 1–3 轮）。
  4. **留一法博达共识表决**：实时计算 **Borda Count**、留一法 **Kendall's W** 协同一致度与共识指数（0–100%）。
  5. **首席枢机裁决**：传入完整共识榜单与真实模型名（正文禁用 `Alpha/Beta` 等代号），强制吸收票选前两名核心干货，输出五段式平实中文《决策白皮书》，内置单席降级、慢席防阻塞保护与裁决席故障转移，支持随时追加约束再博弈。
- **三种思辨协议**：`deep_debate`（5 阶段深度思辨）、`fast_council`（3 阶段快速合议）、`red_blue`（红蓝对抗施压）。
- **全屏主工作台 + 右侧栏分屏，全场景一眼可见**：
  - **左侧导航栏常驻「枢机议事」入口**：点击即打开全宽大屏主工作台（在首页也能直接发起，无需先建对话）
  - **主输入框右下角「枢机」按钮**：紧邻 `+ 同问` 左侧，首页与任意对话均可一键直达
  - **对话右上角「枢机」按钮**与**右侧栏 `+` 引导卡片**、**会话标题右键菜单**
  - 全局快捷键 **`Ctrl+Shift+G`**（macOS `⌘⇧G`）：对话中打开右侧栏分屏，首页自动切至全宽主工作台
  - 主输入框 **`/council 你的议题`**（不污染主对话记录）
  - 对话模式下支持勾选 **「带上主对话」**（只读提取当前主会话上下文，绝不写回主会话）
- **5 项原生 DSH Agent 工具（无需 MCP Server）**：
  - `agora_consult`（快速多 AI 盲评第二意见）
  - `agora_deliberate`（完整五阶段深度辩论 / 红蓝对抗）
  - `agora_followup`（基于已有卷宗追加约束再博弈）
  - `agora_list_sessions` / `agora_get_dossier`（检索与读取历史决策白皮书）
  - 内置防递归环路保护，主对话 Agent 发起的议事同样落盘并实时出现在右侧栏「卷宗」中。
- **会前共享事实预检索 + 联网查证工具（零外部依赖）**：勾选「联网与查证」后，阶段一之前先自动提炼 2–3 条精短关键词并发联网核实，生成**共享事实卡片**供全部席位（含 ACP 通道模型）共用；同时支持席位按需调用 `web_search`（复用 DSH 原生 `ctx.web.search` 并支持空结果自动精简重试）、带 SSRF 防护的 `fetch_url`、确定性财务/数学计算器 `calculate`（含 `compound` / `pmt` / `npv` / `pct`）、`current_time` 与 `query_past_decisions`。
- **慢席防卡死与一键跳过**：结构化打分阶段内置单席超时保护与法定人数宽限倒计时，避免单个慢思考模型拖死全场；进度栏同时提供 **「跳过慢席」** 按钮（`POST /dshx-agora-council/skip-phase`），随时一键放行进入下一阶段。
- **内置「度支」费用账本与本地卷宗持久化**：按四桶互斥 Token 与实时汇率（共享 `~/.dsh/dshx-token-cost/rate.json`）实时折算每席、每场与按日/按模型估算费用（¥ / $）；原子 JSON 落盘至 `~/.dsh/dshx-agora-council/sessions/`，支持一键复制结论与导出完整 `.md` 决策白皮书。

---

## 安装到 DeepSeek Harness

### 方式一：本地一键安装到桌面 Profile（推荐）

先从系统托盘完全退出 DeepSeek Harness，然后在插件目录执行：

```bash
# 先预览将要修改的项
node install-profile.mjs --dry-run

# 执行安装（默认以目录链接方式挂入 ~/.dsh/profiles/desktop，支持热改；加 --copy 可改为复制文件）
node install-profile.mjs
```

重新启动 DeepSeek Harness 即可在右侧栏 `+`、快捷键 `Ctrl+Shift+G` 或 `/council` 中使用。

如需卸载（保留历史决策卷宗数据）：

```bash
node install-profile.mjs --uninstall
```

### 方式二：通过 `dsh` / DSH Market 安装

本插件已按 `dsh-plugin` 规范配置 `dsh.bundle.patch`、`dsh.client`、`dsh.marketplace` 与 `dsh-plugin.naming.json`，推送至 GitHub 仓库（打上 `dsh-plugin`、`cordis-plugin` topic）或发布到 npm 后即可直接通过 DSH 插件市场安装。

---

## 可选配置（`cordis.patch.yml`）

如需自定义默认项，可在 `~/.dsh/profiles/desktop/cordis.patch.yml` 中添加覆写：

```yaml
- id: dshx-agora-council
  name: dshx-agora-council
  config:
    defaultMode: deep_debate       # deep_debate | fast_council | red_blue
    defaultRebuttalRounds: 1       # 1-3
    maxContextChars: 60000         # 「带上主对话」最大字符数
    maxOutputTokens: 0             # 0 = 使用模型默认上限
    requestTimeoutSeconds: 600     # 单次模型调用超时（秒）
    critiqueTimeoutSeconds: 90     # 盲评/投票阶段单席硬超时（秒）
    proposeGraceSeconds: 75        # 立论/交锋达法定人数后慢席宽限（秒，0=关闭）
    critiqueGraceSeconds: 45       # 盲评/投票达法定人数后慢席宽限（秒，0=关闭）
    enableAgentTools: true         # 是否向主对话 Agent 注册 agora_* 工具
    enableWebSearchTool: true      # 是否允许联网搜索（复用 DSH ctx.web.search）
    enableFetchUrlTool: true       # 是否允许带 SSRF 防护的 fetch_url
    enablePreflightFactCheck: true # 开启查证时是否执行会前共享事实预检索
    maxSessions: 200               # 本地保留卷宗上限
```

---

## 运行自动化测试

```bash
npm test
```

测试自动探测本机已安装的 DeepSeek Harness 运行时（使用真实的 `@deepseek-ai/dsh-llm`、`@deepseek-ai/schemastery`、`@deepseek-ai/dsh-tools` 进行契约验证），在无 DSH 环境的 CI 机器上自动降级为内置契约替身。
