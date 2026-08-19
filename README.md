# 📋 私人全能剪贴板 / Private Clipboard

> 自托管全能剪贴板：文字、图片、文件统统一键保存，支持收藏目录分组与「限时直通分享链接」。
> A self-hosted all-in-one clipboard: save text / images / files with one click, organize favorites into folders, and share via time-limited direct links.

**Version / 版本：v1.0.0** · **License / 许可证：MIT**

**作者 / Author：上海翔远工作室（Shanghai Xiangyuan Studio）· MilesYang**

---

## ✨ 特性 / Features

| 中文 | English |
| --- | --- |
| 零配置快速部署，一条命令跑起来 | Zero-extra-config deployment, up in one command |
| 文字 / 图片 / 文件统一保存 | Unified saving for text / image / file |
| 快捷录入 + 传统录入双模式 | Quick-entry and classic-entry modes |
| 拖拽、Ctrl+V 粘贴即可收集 | Drag & drop / Ctrl+V paste to collect |
| 收藏目录管理（工作参考、设计素材…） | Favorite-folder management |
| 关键字 + 类型筛选 + 分页 | Keyword + type filter + pagination |
| 限时直通分享链接（3 天有效，无鉴权） | Time-limited direct share link (3-day TTL, no auth) |
| SQLite 存储，数据即文件，导出即备份 | SQLite storage, data lives in one file, easy backup |
| 单文件部署，无外部服务依赖 | Single-process deployment, no external services |
| 时间展示统一北京时间（Asia/Shanghai） | Time displayed in Beijing time (Asia/Shanghai) |

首次启动会自动写入一条**欢迎示例数据**（含示例收藏目录），开箱即有演示内容可看。

On first start, a **welcome sample record** (with a sample favorite folder) is seeded automatically, so there is something to look at immediately.

---

## 🚀 快速开始 / Quick Start

需要 **Node.js ≥ 18**（自带更好：SQLite 免安装）。

Requires **Node.js ≥ 18**. No other runtime needed (SQLite is embedded).

```bash
# 1. 获取代码 / Get the code
git clone https://gitee.com/<your>/private_clipboard.git
# or
git clone https://github.com/<your>/private_clipboard.git

cd private_clipboard

# 2. 安装依赖 / Install dependencies
npm install

# 3. 配置 / Configure
cp config.example.json config.json
#   编辑 config.json：修改 username / password / auth_secret，并按需设置 public_base_url

# 4. 启动 / Start
npm start

# 5. 打开 / Open
# http://localhost:3000   默认账号见 config.json
```

> ⚠️ 生产环境务必修改 `auth_secret` 与 `password`，并将 `public_base_url` 指向你的公网地址。
> ⚠️ In production, always change `auth_secret` and `password`, and point `public_base_url` to your public address.

---

## ⚙️ 配置 / Configuration

复制 `config.example.json` 为 `config.json`（已 gitignore），所有字段也支持环境变量覆盖：

Copy `config.example.json` to `config.json` (gitignored). Every field can also be overridden by environment variables:

| 配置文件字段 | 环境变量 | 说明 |
| --- | --- | --- |
| `username` | `PRIVATE_CLIPBOARD_USERNAME` | 登录用户名 |
| `password` | `PRIVATE_CLIPBOARD_PASSWORD` | 登录密码 |
| `auth_secret` | `PRIVATE_CLIPBOARD_AUTH_SECRET` | 登录 Cookie 签名密钥（≥32 位随机串） |
| `public_base_url` | `PUBLIC_BASE_URL` | 生成分享直链时使用的对外地址 |
| `port` | `PORT` | 监听端口（默认 3000） |

未配置 `username/password` 时，服务仍会启动，但登录接口返回 `server_not_configured`，方便你第一时间发现漏配。

---

## 📡 主要 API / Main API

统一前缀 `/api/private_clipboard`，登录后使用（Cookie 会话）。

| Method | Path | 说明 |
| --- | --- | --- |
| POST | `/auth/login` | 登录 |
| POST | `/auth/logout` | 注销 |
| GET | `/auth/me` | 检查登录态 |
| GET | `/list` | 列表（支持 `view/type/keyword/folder_code/page/page_size`） |
| POST | `/text` | 保存文字 |
| POST | `/upload?filename=&mime=` | 上传图片/文件（≤200MB） |
| GET | `/file/:id` | 下载原文件 |
| POST | `/folders` / PATCH `/folders/:code` / DELETE `/folders/:code` | 收藏目录增改删 |
| GET | `/folders` | 收藏目录列表（含数量） |
| POST | `/favorite` / `/unfavorite` | 收藏 / 取消收藏 |
| POST | `/share/create` | 生成 3 天有效的限时直通链接 |
| DELETE | `/:id` | 删除（负数为整组分） |

公开路径（无鉴权）：`GET /share/clip/:token` —— 仅供分享链接使用。

---

## 🛠 部署 / Deployment

与普通 Node 服务完全一致：**先起服务（默认 3000），再用反向代理（Nginx / Caddy / IIS）对外暴露 HTTPS**。

```nginx
# Nginx 示例
server {
    listen 443 ssl;
    server_name clipboard.example.com;
    # ssl_certificate ...; ssl_certificate_key ...;

    client_max_body_size 210m;            # 允许 200MB 上传
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

> 分享直链需要外层域名可访问；请把 `public_base_url` 配成 `https://clipboard.example.com`。

---

## 🔁 版本与升级约定 / Versioning

- 当前版本：**v1.0.0**
- 本项目阶段规划：v1 系列维护基础剪贴板能力；当加入新功能时升版为 **v2.0**，并同步更新 `package.json` 的 `version` 与 README 的版本说明。
- 从 v2 起，建议在 `CHANGELOG.md` 记录每次变更（日期 / 新增 / 修改 / 修复）。

---

## 📂 目录结构 / Structure

```
private_clipboard/
├── server.js            # 独立服务：静态 + API + 分享直链
├── package.json
├── config.example.json  # 配置示例（config.json 请自行复制并填写）
├── public/
│   ├── index.html       # 前端页面
│   ├── clipboard.css
│   ├── clipboard.js
│   └── common.css
└── docs/
    └── PORT_TO_TOOLBOX.md  # 与上游工具箱版本的回流合并说明
```

---

## 🙏 致谢与许可 / Credits & License

- 本项目由 **上海翔远工作室（Shanghai Xiangyuan Studio）· MilesYang** 开发并开源。
- 基于 [MIT License](./LICENSE) 发布，欢迎 Star、Fork、提交 Issue 与 PR。
- 如果它对你有所帮助，欢迎到 GitHub / Gitee 点个 Star ⭐。