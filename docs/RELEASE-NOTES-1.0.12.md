# HHAIStudio 1.0.12 发布记录

> 更新：2026-12-03。本版是**品牌改名 + 图标回归 + Seed Audio** 的一次重建；构建、自动门禁与打包态冒烟已通过，安装后人工 QA 仍待执行。

## 1. 版本与基线

- 三个工作区包统一为 **1.0.12**：`@hhai-studio/desktop`、`hhai-studio`、`@hhai-studio/shared`。
- `whats-new.ts` 的 `version` = `1.0.12`，五语各 3 条说明（中文、英、日、韩、西）。
- 构建基线：`250518a`（fix(ui): keep Seed Audio's target languages out of the language-switcher check）；本记录与门禁脚本的收尾在同批文档提交里。

## 2. 本版改了什么

1. **品牌与包名**：npm 包与工作区标识改为 `hhai-studio` / `@hhai-studio/*`；`openfilm` 仍作为 bin 别名保留，仓库指向 `github.com/Daihao-H/hhaistudio`，npm 包公开。
2. **Seed Audio**：音效库新增文生音频、参考配音（最多 6 段、每段 2–30 秒、单段 <15 MB）与视频翻配（4–360 秒），30 个目标语言按服务文档命名。
3. **图标回归 R1 黑底**：按清单第 13 条方案②，`build/icon.ico`、`icon.png`、`icon-dev.png`、`logo-1024.png` 按 `qa\stage1\fixtures\brand-icons\` 基准字节还原（12 个落点 SHA256 全部相等）；删除 `icon_white_black.*` 三件；exe / 安装器 / 卸载器 / 窗口图标统一读 `build/icon.ico`。
4. **打包只带一代 UI 资源**：构建前清空 Studio `dist`，并拒绝重复的 hashed 资源；时间重映射文案改走 i18n。
5. **门禁修复**（不放宽判据）：
   - 打包态冒烟门禁按实际包名解析 `node_modules/hhai-studio`（旧名 `openfilm` 作回退），修复改名后 5 项假失败。
   - Seed Audio 的目标语言字段由 `name` 改为 `label`，避免被“语言切换入口”正则误判；词组本身不变。
   - 语言产物探针支持反引号模板词条（4 条正反匹配断言），不再把模板字符串误报为缺翻译。
   - 阶段一 1.1.3 复用 1.1.4 的「已批准删除」清单；`部署说明.md` 登记为有意不导入（上游 0.3.2 部署记录，含 OpenFilm 品牌与 `D:\OPENFILM` 路径）。

## 3. 测试与门禁

| 项目 | 结果 |
|---|---|
| `openfilm` 全量 | **3511 项：3482 通过、0 失败、29 跳过**（约 20 分钟） |
| 桌面端全量 | **515 项：511 通过、0 失败、4 跳过** |
| Seed Audio 专项 | 18/18 通过（前后端参数、边界与错误处理） |
| TypeScript | `hhai-studio`（server + ui）与 `@hhai-studio/desktop`（chat + shell）均通过 |
| 语言源码门禁 `-SkipProduct` | exit 0；仅剩 es/ja/ko 各少 403 键的已降级 WARN（en/zh-CN 各 4456） |
| 语言产物门禁 | **exit 0，全过**（中文词包在、四语词包不在、音频域 446/446 键齐全） |
| 阶段一门禁 | **PASS**：核心 55 项通过、0 失败、2 WARN、3 SKIP；1.9 图标 **6/6 PASS** |
| 打包门禁 | asar 静态导入 `MISSING=0`；S1–S4 **7/7 PASS**；最终 `GATE: PASS` |

阶段一 3 项 SKIP 需外部动作：1.6.1 / 1.6.2（Studio 服务探测，未传 `-StudioPort`）、1.7.7（下载入口实机请求）。

## 4. 产物

- **当前签名测试包**：`apps/desktop/.release/artifacts/HHAIStudio-Setup-x64-1.0.12-B8D0E984-test-signed.exe`（含 `.blockmap` 与 `.sha256.txt`）
- 大小：**894,307,928 字节**
- SHA256：`B8D0E98426D81FF7F8514F02B3729E3709CA7539F259AB1582ADB3FEEE7BED9E`
- 构建/签名时间：2026-12-04 08:19:21 +08:00；FileVersion / ProductVersion = `1.0.12`。
- 签名：`CN=HHAIStudio Test Signing`，SHA256 + DigiCert RFC3161 时间戳；安装器、应用 exe 与构建日志中的卸载器均已签名。签名证书是**自签名测试证书**，`Get-AuthenticodeSignature` 为 `UnknownError`（链不受信任），其他电脑仍显示“未知发布者”，**不是正式 OV/EV 发布签名**。
- 未签名历史包：`HHAIStudio-Setup-x64-1.0.12-5E48927F.exe`（2026-12-03 23:36:37，894,280,541 字节，SHA256 `5E48927F…34798`），仅留作构建对照，不再作为交付首选。
- 更新通道：无 `app-update.yml` / `latest*.yml`。
- 图标：随包 `resources\icons\icon.ico`（40,047 B）与 `icon.png`（85,940 B）为 R1 母版；从 exe 与安装器提取的图标像素统计均为 **83% 黑 / 6% 白**，确认黑底白波形。
- 原生库：剔除非本平台文件 9 项、249,082,787 字节（237.5 MB），复扫残留 0（报告 `639E8F10-prune-foreign-native.txt`）。
- 打包态启动：隔离临时 home/library/trash/shared home，`/api/health` 返回 `version=1.0.12 app=true`、`filmOrigin=http://localhost:4749`，编辑器首页 HTTP 200；验证后进程已关闭、4748/4749 已释放，临时 home 无 Mozart 会话。签名后于 2026-12-04 再次隔离启动，结果相同。
- 签名后语言内容：直接运行 `probe-locale-only.mjs --product`，产物层 15 项全部通过（中文词包、无四语入口、音频域 446/446）；进程退出码中的 1 仅来自未降级的 es/ja/ko 词条数警告，包装脚本按既有规则降级为 WARN。

## 5. 构建警告（不隐瞒）

1. Studio 与桌面壳主 bundle 超过 500 kB（本次 Studio 主包约 2.5 MB），属既有单入口桌面结构；未为消提示而盲目拆包或调高阈值。
2. `zod@4.6.6` 两处 `@__PURE__` 注释位置被 Rollup 提示，注释会被移除；无解析错误，测试与构建均通过。
3. Playwright 提示当前 Windows 不在其官方支持列表，回退下载 win64 的 FFmpeg/Winldd；下载成功，S3/S4 与冒烟通过。
4. `win-unpacked\resources\runtime\ms-playwright\...\debug.log` 是 Playwright 自带文件，不是本次构建残留。

## 6. 未执行（不得写成已验收）

- 未运行安装器，未覆盖安装旧版；D1–D8（含图标六位、快捷方式、资源管理器、任务栏、窗口、应用内展示位）未人工核对。
- 真实音视频生成、Seed Audio 真实付费调用、Mozart 登录持久化未验证。
- 因此本包的准确表述是：**自动构建、门禁与打包态冒烟通过的可部署候选包**。
