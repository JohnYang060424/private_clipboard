# 开源版 → 工具箱版 回流合并说明

本开源项目（private_clipboard）是从 TRAE-Toolbox 的 `public/tools/private_clipboard` + `src/server/private_clipboard.js`
独立剥离出来的。两边保持**核心业务逻辑一一对应**，因此开源修复 / 新功能可以低成本回流到工具箱。

## 文件对应关系

| 开源版 | 工具箱版 | 差异说明 |
| --- | --- | --- |
| `server.js` | `src/server/private_clipboard.js` | 开源版去掉了工具箱鉴权（GUID/JWK/九宫格）与 `~/Toolbox_local_creds.env.local` 读取，新增 `config.json` 加载、种子数据与独立服务挂载。**业务路由体（/list /folders /favorite /unfavorite /text /upload /delete /share/create /file/:id）逐行一致** |
| `public/index.html` | `public/tools/private_clipboard/index.html` | 开源版本地化 `common.css`、favicon 改 data-URI、脚本相对路径 |
| `public/clipboard.js` | `public/tools/private_clipboard/clipboard.js` | 开源版删除了 `set_token` 与 `auth/local_creds` 自动填充逻辑、调整了两处提示文案 |
| `public/clipboard.css` | `public/tools/private_clipboard/clipboard.css` | 完全一致 |
| `public/common.css` | `public/common/common.css` | 开源版抽取自工具箱公共样式（仅基础部分） |
| `config.example.json` | （无） | 开源版特有，工具箱走 `~/Toolbox_local_creds.env.local` |

## 回流步骤（开源改进 → 工具箱）

1. 只回流**业务功能**，不回流开源特有的配置/种子/静态挂载。
2. 把 `public/clipboard.js` 的改动逐段对比 `public/tools/private_clipboard/clipboard.js`，手动合入（工具箱版保留 `set_token` / `local_creds` / 九宫格文案分支）。
3. 把 `server.js` 中对应路由体的改动合入 `src/server/private_clipboard.js`。
4. 工具箱改完代码后，按 `.trae/rules/` 要求自查鉴权（Rule 12）与安全基线，并验证工具箱整体不受影响。

## 反向规范（工具箱 → 开源）

- 工具箱新增剪贴板功能时，若属于通用产品能力，应同步评估是否补进开源版，确保两个版本功能不脱节。
- 禁止把工具箱私有逻辑（九宫格鉴权、JWT、本地凭据、内网域名、真实密钥）写进开源版。