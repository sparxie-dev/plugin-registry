## 变更类型

- [ ] 新增插件
- [ ] 更新版本
- [ ] 修改元数据 / 下架

## 插件信息

- **Plugin ID**：`ext.<vendor>.<game>`
- **仓库地址**：`https://github.com/<owner>/<repo>`
- **Release 地址**：`https://github.com/<owner>/<repo>/releases/tag/v<version>`

## 提交前检查

- [ ] 已在插件仓库发布公开 GitHub Release，附件包含 `<id>-<version>.zip` 和 `<id>-<version>.sha256.txt`（建议使用 [plugin-template](https://github.com/sparxie-dev/plugin-template) / [plugin-tools](https://github.com/sparxie-dev/plugin-tools) 的发布工作流）。
- [ ] `plugins/<id>.json` 中的 `abiMajor`、`abiMinor`、`caps` 与插件包内 `plugin.json` / `module.dll` 完全一致。
- [ ] `privacyNote` 如实说明联网行为、进程注入或注册表/文件改动。
- [ ] 本地已通过校验并重新生成索引：
  - `node scripts/validate.mjs --verify-remote`
  - `node scripts/build-index.mjs`
