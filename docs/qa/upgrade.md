# 升级、备份与回退验证

2026-12-20 在 macOS 26.6.2 arm64 上，使用 v0.5.2 后的候选工作树、合成资料和隔离的 SQLite 文件验证。**两条数据库恢复路径通过，双端安装升级仍待实机验收。** 未读取用户数据库、凭据或现有应用安装目录。

## 旧库和历史归档

| 来源 | 测试数据 | 结果 |
| --- | --- | --- |
| v0.1.0 · `4e6c3b4` | 前 8 个迁移，书签、目录、收藏提示词、标签关联、带二进制资源的技能、主题、日记和待办 | 升级前自动生成独立旧库。日记和待办各 1 条在副本中完整保留。其余旧字段在升级后全部相符，新增默认单词本。 |
| v0.5.1 · `e2e0906` | 全部 14 个迁移，另含书签置顶、单词和自建单词本、掌握状态、今日状态 | 与 v0.5.2 的 14 份 SQL 逐字节一致。升级前后 15 张业务表逐字段比对相符，未生成多余的旧库副本。 |

1. 用 Git 标签下的 SQL 和原归档模块核对版本。按各版迁移顺序创建独立的 WAL 数据库，写入中英混排内容及关联记录。用 `VACUUM INTO` 制作原件，调用[现有 Rust 实现](../../src-tauri/src/database_backup.rs)的 `backup_legacy` 后迁移。
2. 修改当前提示词和主题，保留恢复前快照。用两个旧版本各自的 `createBackupArchive` 生成 ZIP，再用[当前归档模块](../../src/features/settings/backupArchive.ts)解包。原件与解包数据库逐字节一致。当前格式的安全副本同样保存并读回。
3. 先用无效数据库验证失败时当前提示词不变。再用实际的 `prepare_backup` 和 `restore_into` 恢复旧备份，关闭并重新打开连接。恢复结果与直接升级的业务字段和技能资源一致。最后用安全副本恢复，重开后与恢复前修改过的资料一致。
4. 只读复核两组共 17 个数据库文件及快照，`PRAGMA integrity_check` 均为 `ok`，`PRAGMA foreign_key_check` 均无记录。比较迁移编号、描述、成功标记和校验值，排除各次独立执行的安装时间与耗时。原件及 ZIP 的 SHA-256 均未变化。

**第 12 号迁移会移除活动库中的日记和待办表。** 从含旧表的数据库首次升级时，保留 `fangcun-before-migration-12-*.db`。从历史 ZIP 恢复时，保留原 ZIP。新版界面无法直接查看这两类记录，回查时可在副本上使用只读 SQLite 工具。

## 失败处理与证据

| 场景 | 期望与验证 |
| --- | --- |
| 手动导出 | 保留系统保存框和明确覆盖的行为。读回目标文件并逐字节核对，失败显示换目录重试的提示。建议每次使用新文件名，避免写入中断影响唯一的旧备份。 |
| 导入检查 | 先核对文件类型和大小。文件超过 128 MiB 或 ZIP 中必需条目的预计解压大小超过 128 MiB 时，等待用户确认。允许取消，允许继续。仅提取数据库和清单，确认恢复时使用已经过预览的字节。 |
| 恢复保护 | 快照创建失败、读取不完整、临时快照清理失败、安全副本写入失败或读回不一致时，在调用原生恢复前中止。安全副本使用独占新建。存储不可用时等待用户看完安全副本路径再重载。 |
| 原生拒绝 | 损坏文件、迁移不匹配、缺失列、事务占用的回归测试均通过。失败后已有连接仍可用。 |

可在仓库根目录运行以下针对性检查。

```sh
pnpm exec vitest run src/features/settings/BackupService.test.ts src/features/settings/backupArchive.test.ts src/features/settings/SettingsPage.test.tsx
pnpm typecheck
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib database_backup::
```

本轮前端 3 个测试文件共 50 项通过，类型检查通过。Rust 数据库模块 3 项通过，按模块过滤其他 135 项。前端单测使用模拟对象。另用真实文件系统和只读 SQLite 运行 [BackupService](../../src/features/settings/BackupService.ts)，模拟 Tauri IPC 和用户选取中文文件名。两组普通导出与安全副本的数据库逐字节相符。各模拟一次安全副本少写最后一个字节，均在调用恢复前中止，临时快照残留为零。核对了 Tauri 现有权限与锁定插件实现，系统打开和保存框把所选文件加入访问范围，应用数据目录已有读写权限，无需增加能力授权。

本机证据位于 `output/goal/upgrade/`，不随仓库分发。迁移、归档、恢复、只读比对和服务实测分别见 `migrations.log`、`archive.log`、`restore.log`、`check.log` 和 `service.log`。单测和类型检查见 `backup-tests.log`、`rust-db.log`、`types.log`。Node 25.1.0 下两份相同的 128 MiB 数组逐字节核对，各运行 3 次，`every` 与循环的中位数分别为 1650.4 ms 和 164.2 ms，见 `readback-bench.log`。此数据仅衡量内存比对，未测原生 WebView 端到端耗时。

## 双端安装验收和回退

- [ ] 每个系统使用独立测试账户与合成资料，保留旧版应用或可重装安装包。按设备记录版本、路径、配置、链接和文件校验值。旧版导出 ZIP 后退出应用，另存完整应用数据与配置目录，核对备份可读。数据库 ZIP 不覆盖所有偏好和凭据，详见[备份范围](../usage.md#数据保存与联网行为)。
- [ ] macOS 分别验证 Finder 替换和应用内更新。Windows 验证 NSIS 覆盖安装。核对首次启动、重启、资料关联、偏好和旧版快照，测试中文路径、可移动目录、权限不足、磁盘空间不足与取消。
- [ ] 在隔离账户中用原生文件框导出、检查、取消、再确认恢复。记录安全副本路径，重开后从 `fangcun-before-restore-*.zip` 回退，逐项核对。额外验证大文件取消、完整恢复和峰值内存。当前仍在内存中处理 ZIP，大文件确认仅用于预警。
- [ ] 若验收失败，退出应用并另存故障现场。先在独立位置恢复成套的旧版应用与对应数据、配置及链接，验证后再安排切换。禁止用唯一旧库试跑升级或混用不同快照的 WAL 文件。两端都通过前保留回退资料和排查证据，之后保留当前正式版及紧邻上一版的可恢复备份。

## 第十三轮更新恢复、资料保护与回滚验证（U1 / D1 / D2 / R1 / C02 / C08）

2026-12-20，基线提交 `816995f`，使用隔离 `CARGO_TARGET_DIR`（`output/goal/round13-updater/target`）与本地模拟 HTTP / 合成 SQLite 资料验证，未接触真实用户数据库或系统钥匙串，检出 0 项产品缺陷。详细报告、日志与复现脚本保存在本机 `output/goal/round13-updater/REPORT.md`。

- **定向测试套**：Rust `updates:: database_backup:: record_write:: draft_guard:: ai_service::` 95/95 通过（0 失败，0 跳过）；前端 Vitest 11 个测试文件 111/111 通过，隔离前端恢复测试 `u1_frontend_recovery.test.tsx` 1/1 通过。
- **U1 更新失败恢复**：
  - **真实超 180 s 慢网对照**：本地回环以 62,000 B/s 限速分发正式签名的 `Fangcun_0.5.2_aarch64.app.tar.gz`（11,615,753 B，SHA-256 `5638f142...f9e94`）。旧 180 s 总超时策略在 180.00 s 收到 11,160,000 B 时中止；当前 `transfer_client()`（`connect_timeout(15s)` + `read_timeout(45s)`）首轮在 187.34 s 收齐全部 11,615,753 B 并通过生产 minisign 验签（190 次进度事件）。
  - **空闲停滞、断流与限流**：体部空闲超时触发「更新连接超时，请检查网络后重试」，保留已下字节并通过 `Range: bytes=3-` 与 `If-Range: "v1"` 续传；中途断流分别验证 206 续传、服务端忽略 Range 返回 200 全量重置、416 归零重试、异常 `Content-Range`/ETag 拒绝并清零（「服务器返回的续传位置不符，请重新下载」）、503 限 3 次重试并保留字节；HTTP 429 与 403 立即停止（`server_requests == 1`，零重试风暴，保留已下 3 B，`verified_bytes() == None`）。
  - **无长度流与坏签名**：chunked 无 `Content-Length` 发送 `total: null` 不确定进度并在 `verifying` 补齐 `total: 6`，中途断流可恢复，关闭截断流经验签拒绝并丢弃文件；篡改正文、畸形签名、版本绑定不符、真实 v0.5.2 单比特翻转（`BAD_SIGNATURE`）及以 v0.5.1 归档/签名冒充 v0.5.2 均拒绝并清除已下载字节。
  - **暂停续传、安装失败与草稿保护**：活跃传输与退避等待中暂停均保留部分字节并支持同会话 `Range`/`If-Range` 续传，重新检查仅对同版本同签名保留进度（离线重查维持暂停态）；非 `.app` 被 `is_app_binary` 拒绝；`draft_guard::ensure_ready_for_update()` 拦截主窗或翻译浮窗编辑/保存期间安装；`update.install` 报错保留已验签槽位，前端维持 `ready` 允许免重下重试；安装后新增编辑触发 `awaitingRestart` 提示保存并手动重启。
  - **文案核查**：全仓 `src/`、`src-tauri/src/`、`docs/` 检出 0 处跨重启续传承诺，核对 `Updates.tsx:136`、`docs/usage.md:66`、`docs/releases/next.md:61` 与 `docs/store/support.md:25` 均明确说明仅在本次打开方寸期间可继续下载。
- **R1 / C08 历史迁移、坏包拒绝与安全副本回滚**：
  - Git 标签迁移 SQL 与当前 HEAD 逐字节一致：v0.1.0（`4e6c3b47`，8 份）、v0.5.1（`e2e0906e`，14 份）、v0.5.2（`2ea82a2e`，14 份）。仅 v0.1.0 自动生成 `fangcun-before-migration-12-*.db` 保留 `daily_entries`（1）与 `todos`（1），v0.5.1 与 v0.5.2 不生成多余旧库副本。
  - 8 类 ZIP 级损坏（非 ZIP、截断 ZIP、缺库、缺清单、重复 `fangcun.db`、坏 JSON、`formatVersion: 2`、截断 SQLite）与 9 类 Rust 数据库级损坏（乱码、截断文件头、空迁移、版本 999、校验和篡改、缺失 `prompts`、缺失 `skills.package_data`、孤儿外键、活事务占用）均被拒绝，恢复前后原库逐字节未改。
  - 安全副本 `fangcun-before-restore-*.zip` 注入截断与单比特翻转写入故障均在调用 `restore_database` 前报错「安全副本未通过读回校验」中止且零临时残留；正常恢复重开与直接升级 15 张表一致，由安全副本回滚重开与恢复前一致。28/28 份数据库快照只读复核通过 `PRAGMA integrity_check == ok` 与 `PRAGMA foreign_key_check == []`。
- **D1 / D2 事务回滚、技能 PNG 逐字节保真与退出草稿保护**：
  - 多进程 WAL SQLite 下对书签、提示词、技能在第 2 条标签注入 `BEFORE INSERT` 中止并让子进程异常退出（退出码 71），父进程独立重开确认失败新建零孤儿行、失败更新保留全部原字段/标签/PNG 且重试成功。
  - 跨越 v0.1.0、v0.5.1、v0.5.2 × 5 个阶段共 15 处检查点，`parseSkillZip` → SQLite → `SkillsRepository` → `buildSkillExport` 逐字节一致：`assets/cover.png`（24,608 B）SHA-256 `b61c5a8677123ee6312265f9f94d762222a4e6409b6aac089fd1690a00340e3e`、`assets/diagram.png`（70 B）`c414cd0e204de974f73753c7e28d7638e7b3691bb8b1a2bab6b25bb7fed7ce77`、`skills.package_data`（20,928 B）`f2cce6e3191e616bb49e69f480313e053a2e9017252147b8f666dedf334ecc05`。`BackupService.createBackup()` 与安全副本内数据库逐字节一致（v0.1.0 `e8fee02c...1ef9fb`、v0.5.1 `fdca97d6...aca0349`、v0.5.2 `70bb879f...8c2420`）。Rust `draft_guard` 与 `useDraftGuard.test.tsx` 退出保护通过。
- **C02 / D4 旧远程 HTTP AI 配置持久化与阻断**：8 组旧远程、局域网、伪装及通配 HTTP 地址在模拟钥匙串重启后保留完整字段与密钥供编辑（`configured: false`），并在全部 6 条外发路径被 `HTTP_NOT_LOCAL` 严格拦截；回环 HTTP（`127.0.0.1`、`localhost`、`[::1]`）正常放行；本地 307 跨来源重定向拦截后目标 TCP 监听器命中数为 0。
- **未覆盖边界**：真实 macOS `.app` 自覆盖重启（`Update::install` + `app.request_restart()`）、真实签名包 macOS 钥匙串跨重启往返，以及 Windows NSIS/WebView2 真实原地升级仍须结合双端实机安装验收完成。
