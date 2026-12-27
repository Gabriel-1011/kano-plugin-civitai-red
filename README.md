# Kano 启动器社区版 Civitai Red 插件（v1.3.0）

这是一个基于官方开源项目 [syncshio/kano-plugins](https://github.com/syncshio/kano-plugins) 中 `packages/civitai` 改造的 **Kano 本地接管插件**，用于解决预装 Civitai 模型市场缺少 `MOSS Image`、`Anima`、`Krea 2` 等新基模、无法浏览 `civitai.red` 与 NSFW 内容的问题，并支持**模型链接直达**、**内置 Civitai Red 站内浏览器 / 作者主页**及**后台会话保活与轻量内存缓存**。

> **说明与致谢**：本插件代码源自官方开源插件 [syncshio/kano-plugins](https://github.com/syncshio/kano-plugins)。因涉及 `civitai.red` 域名与成人向（NSFW）内容浏览，整理为独立的社区本地插件供玩家自用。

---

## 一、v1.3.0 功能与更新

1. **后台会话保活与轻量纯内存缓存（v1.3.0 新增）**
   - 切到应用 WebUI 或其他页面后再切回“Civitai Red”直接原位恢复：保留当前页面、所选版本、例图索引、生成参数展开态、已加载分页、前进/后退历史及滚动位置，无需重新加载；
   - 请求发起后切去 WebUI 也会在后台继续完成，切回立即可看；
   - 采用有界纯内存 LRU 会话缓存（最多 20 页列表 / 24 个模型 / 32 个版本映射，自动过期且**不写入磁盘、不缓存图片二进制或下载直链**），由站内浏览器与原生模型市场共享，**关闭 Kano 后自动全部释放**（插件停用/热重载时也会立即清空）；
   - 顶栏新增 `↻` 刷新按钮，随时跳过内存缓存强制拉取最新数据。

2. **原生“模型市场 → Civitai Red”搜索框直达增强**
   - 直接粘贴 **模型链接**（`civitai.red/models/...` 或 `civitai.com/models/...`，带 `?modelVersionId=` 会自动置顶对应版本）、**下载/版本链接**（`/api/download/models/<vid>` 或 `/api/v1/model-versions/<vid>`）、**纯数字模型 ID**（如 `3089099`）→ 直接命中该模型。
   - 直接粘贴 **作者主页链接**（`civitai.red/user/<name>`）或 **`@作者名`** → 忽略下拉选项，直接列出该作者全部公开作品。
   - 模型详情介绍顶部自动附加**作者主页**与**模型原页**的 `civitai.red` 直达链接。

3. **新增左侧边栏“Civitai Red”内置浏览器（支持 `Ctrl+K` 命令直达）**
   - **顶部万能直达栏**：贴模型链接 / 版本链接 / 纯 ID 一步直达模型详情；贴作者链接 / `@作者名` 一步进入站内作者主页；输入关键词则搜索探索。支持 `←` / `→` 浏览历史。
   - **站内作者主页**：展示作者头像、作品总数、按类型/基模/排序筛选与分页加载；支持**收藏作者**与**最近浏览**快捷栏（本地持久化在 `api.storage`）。
   - **完整模型详情**：多图轮播 + 可展开的**例图生成参数**（一键复制 Prompt）、点击内部 C 站链接自动站内跳转、点击标签搜索同类模型、版本切换（含抢先体验提示）、触发词一键复制。
   - **双下载通道**：支持选择本地目录后直接加入 Kano 下载队列（**直下**），也支持一键联动打开原生模型市场（自动走 API Key 与应用分类目录）。

---

## 二、安装方法

### 方式一：导入 `.tgz` 包（推荐）

1. 前往 [Releases 页面](https://github.com/Gabriel-1011/kano-plugin-civitai-red/releases/latest) 下载最新的 `kano-plugin-civitai-red-1.3.0.tgz`；
2. 打开 Kano → **设置 → 桌面客户端** → 开启 **“插件开发者模式”**；
3. 打开 **插件管理** 或 **插件开发台** → 点击 **“导入 .tgz 包”**，选择刚才下载的 `.tgz` 文件；
4. 重启 Kano 或刷新插件列表即可看到 **“模型市场 → Civitai Red”** 与左侧边栏 **“Civitai Red”** 入口。

### 方式二：关联本地目录

1. 确认插件目录内直接包含 `plugin.json`、`dist/entry.js` 和 `dist/style.css`；
2. 开启 **“插件开发者模式”** → **“关联本地目录”**，选中该目录即可自动接管。

---

## 三、核心权限与安全性

- `permissions.network`：`https://civitai.red`、`https://civitai.com`
- `permissions.http`：`true`（用于站内浏览器调用公开 `civitai.red` API）
- `permissions.storage`：`true`（仅在本地保存收藏作者、最近浏览与下载目录偏好）
- `permissions.shell`：`["openExternal"]`（用于原站打开按钮）
- 模型介绍 HTML 与版本说明在渲染前经 `DOMParser` 白名单清洗，仅保留安全排版标签与 `http/https` 链接。

---

## 四、一键还原官方原版

本插件不会改动任何 Kano 安装目录内的预装插件文件。只需在 **插件开发台** 停用或移除本地接管条目（或关闭 **“插件开发者模式”**），即可恢复官方预装版。
