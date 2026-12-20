# 资料写入与全局搜索验证

2026-12-20，macOS 26.6.2 arm64，v0.5.2 后的候选工作树。测试只使用合成资料、内存数据库及独立临时文件。未读取或改写使用者的资料。

**结论**　[第一轮评审](review-01.md)中 R1-01 的目录归属丢失和 R1-02 的残留导入均已复现。候选版本在故障注入后保留原资料，并通过关闭测试进程、重开文件和重试验证。搜索工具和设置可以先于资料库显示。以下结果不涵盖双端安装、原生窗口绘制、整机断电或磁盘损坏。

## 搜索耗时

同一进程交替渲染 v0.5.2（`2ea82a2`）和候选版本的 [GlobalSearch](../../src/features/search/GlobalSearch.tsx)。两版共用相同的三个仓库查询和同一个内存 SQLite。每个关键词每个版本预热 2 次，再测 20 次。表中为毫秒，依次列中位数和第 95 百分位，采用向上取整的顺序统计量。

| 查询 | 可点击结果数 | 旧版首条及全部 p50 / p95 | 候选首条 p50 / p95 | 候选全部 p50 / p95 |
| --- | ---: | ---: | ---: | ---: |
| 二维码 | 16 | 182.03 / 185.84 | **3.03 / 5.65** | 141.65 / 146.85 |
| 备份 | 16 | 196.48 / 251.38 | **6.83 / 52.19** | 159.11 / 242.19 |
| PyTorch | 15 | 182.95 / 185.93 | **152.89 / 156.45** | 152.89 / 156.45 |

- Node 25.1.0、Vitest 4.1.11、jsdom、`node:sqlite` 3.50.4。书签、提示词、技能各 5,000 条，每个词各命中 5 条。“二维码”另有一个工具，“备份”另有一个设置入口。“PyTorch”只命中资料。
- 从一次完整查询词的输入事件开始，计至首次观察到可操作的结果按钮、以及全部预期按钮出现。包含防抖、仓库 SQL 和 React DOM 更新。数据库调用通过测试适配器执行，不计跨进程通信、屏幕绘制及磁盘读取。一次查询没有工具或设置时，首条仍需等待资料库。
- 旧版等待 160 ms 后一起查询并展示。候选版立即显示本地入口，资料查询在 120 ms 防抖后分组返回。表中改善不能推导出 SQL 本身提速。前期分开运行时，“备份”全部结果 p95 曾从 183.34 ms 上升到 225.40 ms。交替测量后这一项尾部耗时仍有明显波动，不据此承诺最慢响应时间。

### 复测

从项目根目录执行，先安装锁文件对应依赖。需要带 `node:sqlite` 的 Node。下面的子 shell 仅在基准文件不存在时创建副本，结束时仅清理由本次创建且与标签原件相同的副本。

```sh
(
  set -eC
  baseline=src/features/search/GlobalSearch.baseline.tsx
  test ! -e "$baseline" && test ! -L "$baseline" || exit 1
  git show v0.5.2:src/features/search/GlobalSearch.tsx > "$baseline"
  cleanup_search_baseline() {
    if test ! -L "$baseline" && git show v0.5.2:src/features/search/GlobalSearch.tsx | cmp "$baseline" -
    then
      unlink "$baseline"
    fi
  }
  trap cleanup_search_baseline EXIT
  node_modules/.bin/vitest bench --run src/features/search/GlobalSearch.bench.jsx
)
```

只运行最后一条 Vitest 命令且没有基准副本时仅测候选版本。读取[基准脚本](../../src/features/search/GlobalSearch.bench.jsx)打印的 `first` 和 `all`，不要用整轮测试总时长代替一次查询耗时。

## 数据故障与恢复

旧版的两次独立复现与评审原始数据量不同，故障位置相同或相邻。

| 场景 | 修复前的实测结果 | 候选版本 |
| --- | --- | --- |
| R1-01 两层目录、3 条书签，删除目录后拒绝删除书签 | 目录从 2 个变成 0 个，3 条书签全部失去归属 | 目录与全部归属恢复，置顶、标签关联保留。重试仅删除指定分支，其他目录和书签不变 |
| R1-02 空库导入 3 条，拒绝第 3 条插入并阻止补偿删除书签 | 操作失败后仍残留 2 条无目录书签 | 0 条新增书签和 0 个新目录，重试成功导入 3 条。另测第 4 次写入失败，结果见下表 |

[原生写入](../../src-tauri/src/record_write.rs)只接受主窗口的结构化请求，复用 SQL 插件中已打开的 `sqlite:fangcun.db`。单次操作在同一连接上执行 `BEGIN IMMEDIATE`。读写所需的目录、记录和关联一起提交，错误退出时事务回滚。[书签批处理](../../src-tauri/src/record_write/bookmark_batch.rs)按每组至多 400 个值绑定查询或删除参数，分组之间不提交。前端只在提交成功后发出书签变更事件，删除空目录不发书签变更事件。

### 自动化回归

| 检查 | 结果与证据 |
| --- | --- |
| 书签、提示词、技能新增和修改时拒绝第 2 个标签关联 | [单条事务测试](../../src-tauri/src/record_write.rs)验证新增无残留，修改后原名称、标签、更新时间、书签层级及技能包字节均保留。移除触发器后编辑重试成功，再清空标签也成功 |
| 缺失记录、重复网址、连接池等待超时 | 缺失时不创建目录或标签。重复网址不覆盖原件，大小写不同的标签复用原 ID，保留置顶。占用唯一连接 500 ms 后收到忙提示，原内容不变，释放后重试成功 |
| 结构化数据和网址校验 | 保留技能兼容性与资源列表。拒绝越界字节、空提示词、未知 SQL 字段和不一致的网址。中文域名、路径里的 `^` 与浏览器编码 `%5E` 均通过，`%2F` 不能替代目录分隔符 |
| 空目录、缺失目录与外键关闭 | [批处理测试](../../src-tauri/src/record_write/bookmark_batch_tests.rs)验证空分支删除返回 0 条书签，缺失目录报错，禁用外键时整次拒绝，恢复外键后成功 |
| 跳过重复、补齐资料、故障重试 | 跳过重复不创建目录。补全不覆盖已有标题、简介、图标或归属，完整资料不进入补全队列。更新已有书签后第 3 条插入失败，原 ID、标题、置顶、更新时间、标签和空归属保留。重试得到 1 条更新和 2 条新增 |
| 1,200 条书签 | [仓库测试](../../src/features/bookmarks/BookmarksRepository.test.ts)断言前端只发一次批量请求。Rust 在第 1,200 条插入失败后留下 0 个目录和 0 条书签，重试新增 1,200 条，再次导入跳过 1,200 条。删除最后一批时失败，全部 1,200 条仍在原目录，重试成功 |

### 独立文件与进程重开

补充实验在工作树外执行，使用临时测试程序和 12 个独立 SQLite 文件。每个注入点各测一次，**12/12 通过**。每次失败后，独立的校验进程重新打开文件，四张表逐字段相同，`integrity_check` 返回 `ok`，`foreign_key_check` 无记录。去除故障后，新进程重试均成功。

| 操作 | 分别注入的写入点 | 通过数 |
| --- | --- | ---: |
| 空库，跳过重复策略 | 建根目录、建子目录、插入第 1 条、第 2 条、第 3 条。第 2 条插入对应整批第 4 次写入 | 5/5 |
| 已有第 1 条，补全策略 | 更新原书签、第 3 条插入 | 2/2 |
| 删除两层目录及 3 条书签 | 删除根目录、级联删除子目录、清空书签归属、删除书签、级联删除标签关联 | 5/5 |

独立复现实验步骤如下。此项为临时测试程序的实测，未计入下方自动化用例数。

1. 将候选版 `record_write.rs` 与相邻 `record_write/bookmark_batch.rs` 复制到独立测试目录，在副本模块内加入测试入口，复用同一组 Cargo 依赖编译。入口每次按给定临时文件名打开单连接 SQLx 池，启用 WAL 和 `synchronous=FULL`，执行项目全部迁移并调用 `bookmark_batch::import` 或 `delete_folder`。仅对新建临时库操作。
2. 使用 3 个不同的 `https://example.org/` 路径，记录 ID 为 `id1` 至 `id3`，同属「根目录 / 子目录」。补全场景预置第一条同网址的空标题书签，ID 为 `old`，无目录。删除场景先完整导入 3 条。补全与删除场景均为第一条记录添加置顶和标签。
3. 每次只选表中一个注入点，使用 SQLite 的 `BEFORE` 触发器执行 `RAISE(ABORT, 'injected')`。例如复现第 4 次写入失败时使用 `BEFORE INSERT ON bookmarks WHEN NEW.id='id2'`。导入场景同时禁止删除 `bookmarks` 和 `bookmark_folders`，确保补偿写入不可用。删除场景中，清空归属用 `BEFORE UPDATE OF folder_id ON bookmarks WHEN NEW.folder_id IS NULL`，书签删除用 `BEFORE DELETE ON bookmarks WHEN OLD.folder_id IS NULL`。
4. 保存 `bookmarks`、`bookmark_folders`、`bookmark_tags`、`bookmark_tag_links` 按 `rowid` 排序的全部列。独立子进程调用原生实现，收到写入错误就以状态 71 退出，不主动关闭连接池。另一个进程重新打开文件核对快照和两个 PRAGMA 检查。
5. 只移除实验创建的故障触发器，再启动新的测试进程原样重试。期望空库新增 3 条，补全库新增 2 条并更新 1 条，删除场景移除 3 条书签、两层目录和书签标签关联。完成后清理独立临时目录。

这里的故障是可控的 SQLite 语句中止。测试进程在操作返回错误后退出，未模拟写入中途断电，也未启动或重启完整的 Tauri 应用。安装恢复另见[升级、备份与回退验证](upgrade.md)。

## 核对命令

| 根目录命令 | 本次结果 |
| --- | --- |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib record_write` | 12 项通过，135 项不在此过滤范围 |
| `node_modules/.bin/vitest run src/shared/db src/features/bookmarks` | 10 个文件 95 项通过 |
| `node_modules/.bin/vitest run src/features/search/GlobalSearch.test.tsx` | 21 项通过，含单组及全部失败、选择性重试、过期回包、焦点与输入法、置顶和快捷操作 |
| `node_modules/.bin/tsc --noEmit` | 退出码 0 |

以上为定向回归。完整测试、原生窗口与双端安装状态以[发布清单](../../RELEASE_CHECKLIST.md)为准。
