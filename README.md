# plugin-registry

[Sparxie](https://github.com/sparxie-dev/Sparxie) 的第三方游戏插件索引仓库，供官网 [sparxie.dev/plugins](https://sparxie.dev/plugins) 和 Sparxie 桌面端读取。

> **免责声明**：本仓库只收录第三方插件的公开元数据与发布链接，**不托管二进制文件，也不对任何第三方插件做安全审计或合规背书**。
> 插件在启用后以**管理员权限**在原生进程内运行且无沙箱。用户通过本索引下载后，仍需在 Sparxie 桌面端核对 `module.dll` 与 `plugin.json` 的 SHA-256 并手动确认才会启用。

## 索引地址

聚合索引由 `plugins/*.json` 确定性生成并提交到 `v1/index.json`：

- jsDelivr CDN：`https://cdn.jsdelivr.net/gh/sparxie-dev/plugin-registry@main/v1/index.json`
- GitHub Raw：`https://raw.githubusercontent.com/sparxie-dev/plugin-registry/main/v1/index.json`
- 官网静态镜像：`https://sparxie.dev/plugins/v1/index.json`

数据结构定义见 [`schema/index.schema.json`](schema/index.schema.json) 和 [`schema/plugin-entry.schema.json`](schema/plugin-entry.schema.json)。

## 目录结构

```text
plugins/<id>.json          每个插件一个独立文件，避免 PR 合并冲突
v1/index.json              按 id 排序生成的聚合索引（提交到 main）
schema/                    条目与索引的 JSON Schema
scripts/validate.mjs       静态校验与远端 Release / SHA-256 核对（零依赖 Node ESM）
scripts/build-index.mjs    生成或校验（--check）v1/index.json
```

## 提交或更新插件

1. 先按 [plugin-template](https://github.com/sparxie-dev/plugin-template) 和 [plugin-tools](https://github.com/sparxie-dev/plugin-tools) 的约定，在自己的公开仓库打 tag 发布 GitHub Release（需包含 `<id>-<version>.zip` 和 `<id>-<version>.sha256.txt`）。
2. Fork 本仓库，新建或更新 `plugins/<id>.json`（可参考 [`plugins/ext.skyhua0224.endfield.json`](plugins/ext.skyhua0224.endfield.json)）。
   - `abiMajor`、`abiMinor`、`caps` 须与包内 `plugin.json` / `module.dll` 一致（允许的能力值：`createsProcess`、`injects`、`needsArgs`、`hotParams`、`disableTouchUi`）。
   - `latest.zipSha256`、`latest.dllSha256`、`latest.manifestSha256` 对应 `.sha256.txt` 中的三项哈希。
3. 在本地运行校验并重建索引（需要 Node.js 20+，无需安装任何 npm 依赖）：

   ```bash
   node scripts/validate.mjs --verify-remote
   node scripts/build-index.mjs
   ```

4. 提交 Pull Request。CI 会重新验证条目格式、远端 `.zip` 大小与哈希、`.sha256.txt` 一致性以及 `v1/index.json` 是否同步。

## 许可

本仓库的脚本、Schema 与索引数据采用 [MIT License](LICENSE)。所收录的每个第三方插件归其各自仓库与许可协议所有。
