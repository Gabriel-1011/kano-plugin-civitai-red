# Kano 启动器社区版 Civitai Red 模型市场插件（v1.0.7）

这是一个基于官方开源项目 [syncshio/kano-plugins](https://github.com/syncshio/kano-plugins) 中 `packages/civitai` 改造的 **Kano 本地接管插件**，用于解决预装 Civitai 模型市场缺少 `MOSS Image`、`Anima`、`Krea 2` 等新基模以及无法浏览 `civitai.red` 与 NSFW 内容的问题。

> **说明与致谢**：本插件代码源自官方开源插件 [syncshio/kano-plugins](https://github.com/syncshio/kano-plugins)。因涉及 `civitai.red` 域名与成人向（NSFW）内容浏览，不适合向上游官方仓库提交 PR，因此整理为独立的社区本地插件与说明文档，供遇到同样问题的玩家自用参考。

---

## 一、为什么官方 Civitai 市场搜不到新基模和 `.red` 独占 LoRA？

排查 Kano `v1.0.5` 预装的 `civitai` 插件（`v1.0.6`）后，确认问题由以下三处限制叠加导致：

1. **基模白名单写死为旧列表**：预装插件的 `capabilities.baseModels` 是静态列表，仅包含到 `Flux.2 D`、`Qwen`、`Wan Video` 等条目，没有 `MOSS Image`、`Anima`、`Anima Turbo`、`Krea 2`、`Krea 2 Turbo`、`ZImageTurbo`、`Qwen 2.1`、`MiniMax H3` 等新基模。
2. **域名与网络权限写死 `https://civitai.com`**：未声明 `https://civitai.red` 网络权限，且 API、分页校验和下载校验都写死了 `civitai.com`。
3. **强制三重 NSFW 过滤**：
   - 每次搜索强制传入 `nsfw=false`。实测 `civitai.red` 的 `/api/v1/models` 接口**必须显式传 `nsfw=true`** 才能同时返回 SFW 与 NSFW 全量模型（不传或传 `false` 都会隐藏 `nsfwLevel: 60` 的模型；同时**不要传 `browsingLevel=31`**，会导致接口返回空列表）。
   - 缩略图过滤器会剔除 `nsfw === true` 和 `nsfwLevel > 1` 的图片，并且当模型本身 `nsfw === true` 时会直接清空整个 `thumbnails` 数组。

> **避坑提醒**：切勿直接修改 Kano 安装目录内 `resources/plugins/civitai/` 的文件。预装插件受 `kano-release.json` 密码学签名校验保护，直接改动会导致校验失败，且会被客户端自动更新覆盖。正确做法是通过 Kano 官方支持的“插件开发者模式”加载本地插件接管。

---

## 二、安装方法（零环境依赖，无需安装 Node.js）

### 方式一：导入 `.tgz` 包（推荐，最省事）

1. 从本仓库 [Releases 页面](https://github.com/Gabriel-1011/kano-plugin-civitai-red/releases/latest) 下载 `kano-plugin-civitai-red-1.0.7.tgz`；
2. 打开 Kano → **设置 → 桌面客户端** → 开启 **“插件开发者模式”**；
3. 打开 **插件管理** 或 **插件开发台** → 点击 **“导入 .tgz 包”**（或 **“导入本地 .tgz 归档”**），选中该 `.tgz` 文件；
4. 切回 **模型市场**，确认平台名称已变为 **“Civitai Red”**，基模筛选顶部出现 **`MOSS Image`**、**`Anima`**、**`Krea 2`** 即生效。

### 方式二：关联本地目录（适合自己维护基模列表）

1. 下载并解压本插件目录，确保目录内直接包含 `plugin.json` 和 `dist/entry.js`；
2. 打开 Kano → **设置 → 桌面客户端** → 开启 **“插件开发者模式”**；
3. 打开 **插件管理** 或 **插件开发台** → 点击 **“关联本地目录”**（或 **“关联本地开发目录”**），选中该目录即可自动接管，且后续修改 `dist/entry.js` 支持热重载。

---

## 三、一键还原官方原版

本插件不会改动任何 Kano 原版文件。想恢复官方原版时，只需在 **插件开发台** 或 **插件管理** 中停用、移除该本地插件会话（或直接关闭 **“插件开发者模式”**），Kano 会自动恢复预装的官方 `Civitai` 插件，不留残留。

---

## 四、实用技巧与 DIY 改造

- **下载需要登录的 18+ 模型**：在模型市场点击 API Key 设置（帮助链接已指向 `https://civitai.red/user/account`），填入个人 Civitai API Key 即可正常下载。
- **后续手动新增基模**：用文本编辑器打开 `dist/entry.js`，找到 `baseModels` 字符串，按 Civitai API 返回的准确大小写与空格名（例如 `MOSS Image`，不要写成 `MOSS-Image`）用英文逗号追加即可。
- **与官方 Civitai 共存（双标签模式）**：默认 `plugin.json` 与 `dist/entry.js` 中的 `id` 保持为 `"civitai"`，用于直接接管原标签并兼容工作流缺模型跳转搜索。如果想同时保留原版 `Civitai` 和 `Civitai Red` 两个标签，只需把 `plugin.json` 里的 `"id": "civitai"` 与 `dist/entry.js` 里的 `id: "civitai"` 均改为 `"civitai-red"` 即可。

---

## 五、相对官方 `civitai v1.0.6` 的核心改动清单

| 改动位置 | 官方 `v1.0.6` | 本插件 `v1.0.7` |
| --- | --- | --- |
| `plugin.json` → `permissions.network` | 仅 `https://civitai.com` | `https://civitai.red` 与 `https://civitai.com` |
| `entry.js` → `apiOrigins` / `homepage` | 仅 `https://civitai.com` | 主站切至 `https://civitai.red`，允许 `civitai.red` 与 `civitai.com` |
| `entry.js` → 搜索参数 `nsfw` | 写死 `nsfw=false` | 改为 `nsfw=true`（同时返回 SFW 与 NSFW 全量模型） |
| `entry.js` → 缩略图与模型封面 | 屏蔽 `nsfw` / `nsfwLevel > 1`，清空 NSFW 模型封面 | 保留全部静态图片封面，仅过滤 `video` 与 `.mp4` / `.webm` |
| `entry.js` → 分页与下载域名校验 | 仅允许 `civitai.com` | 使用集合白名单同时兼容 `civitai.red` 与 `civitai.com`，缩略图优化同时兼容 `image.civitai.com` 与 `image.civitai.red` |
| `entry.js` → `capabilities.baseModels` | 旧版静态列表 | 扩充至实测有效的 44 项，置顶 `MOSS Image`、`Anima`、`Anima Turbo`、`Krea 2`、`Krea 2 Turbo`，并补齐 `ZImageTurbo`、`ZImageBase`、`Qwen 2 / 2.1 / 2.1 Turbo`、`MiniMax H3`、`MiniMax H3 Image`、`Flux.2 Klein 4B/9B`、`Flux.3 Klein` 等 |

*(注：本插件移除了未使用的顶层 `import "vue";` 声明，使 `dist/entry.js` 完全零依赖、可直接通过 Node.js 导入测试。)*
