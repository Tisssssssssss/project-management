# 砚台泼墨 · Mac 本机正式版 1.3.7

运行产物：`out/砚台泼墨.app`。本机安装目录：`~/Applications/砚台泼墨.app`。

## 构建

需要 macOS、Node.js 22.12+ 和 Xcode Command Line Tools（图标构建使用 Swift、sips、iconutil）。

```sh
cd mac-app
npm ci
npm test
npm run build
```

若本机尚未安装 Electron 二进制，先运行 `node node_modules/electron/install.js`。本仓库工作机也可复用 `mac-demo/node_modules/electron`。按构建机架构生成；当前产物为本机架构，未做跨架构验收。

App 运行不需要外部 Python、Node 或本地 Codex 运行时。使用 Electron 内置 Node HTTP 与 SQLite；仅绑定随机 loopback 端口，初始启动令牌交换 HttpOnly 会话 Cookie，同源写入检查，页面无 Node 权限，外部导航/新窗口拒绝。

## 数据与恢复

- 数据库：`~/Library/Application Support/YantaiInk/data/workspace.sqlite3`。
- 每次启动先自动备份，保留最近14份启动备份；菜单“文件 → 备份数据库…”可另存完整 SQLite。
- 原有“设置与备份”支持完整 JSON 导出与恢复。SQLite 备份须在 App 退出后人工恢复，恢复前保留当前副本。
- 本次从原网页数据库以 SQLite backup API 做一致性备份后导入；迁移脚本校验完整性、版本与载荷，目标存在即拒绝覆盖。
- 网页数据库、Demo 数据库与 App 数据库相互独立。导入后不会双向同步，请主要在 App 登记，避免两份数据分叉。正式金额和原始业务数据不随代码或 App 安装包分发。
- 首次在没有数据库的机器启动为空工作空间，不生成演示项目。

显式迁移命令（先退出 App，目标必须不存在）：

```sh
node migrate.cjs /absolute/path/source.sqlite3 /absolute/path/destination.sqlite3
```

## 界面与操作

36px Mac 标题区、紧凑侧栏、统一字号、图表填充剩余高度；按屏幕工作区决定默认窗口大小，退出时保存尺寸和比例。标准比例 ⌘0，放大/缩小可在“显示”菜单调整。

⌘N 新建、⌘F 搜索项目、⌘S 保存表单。Excel 导出使用内置 OOXML 引擎，冻结表头、提供筛选、数字金额保持数字类型；文本以 inline string 存储，不作为公式执行。与网页高级排版不完全相同。

## 本轮验证及限制

验证本机启动、原生窗口/菜单、迁移记录对账、会话与跨源拒绝、修订冲突、数据库持久化、备份、目标覆盖保护及 Excel ZIP/XML 完整性。原网页8765保留。

这是本机可用版，使用 ad-hoc 签名，未具备 Apple Developer ID 签名、公证、App Store 分发或自动更新。未声称跨机开箱即用或真实微信认证；本地 App 直接进入工作台，登录/微信仍不是身份认证。

## 本地资料打开（1.1.0）

资料档案中点击文件名称，在本机默认应用（例如 Excel、预览）中打开。旧记录首次通过系统选择器关联原文件；新增资料保存文件标识，路径索引位于应用目录 `file-links.json`，不上传路径或文件正文。文件移动后重新关联。删除记录不删除原件，恢复记录可继续打开。

SQLite/JSON备份不含本地路径索引及文件原件，恢复到另一台机器需重新关联。仅支持常见文档、表格、图片、文本类型，不打开应用程序或脚本。此功能不等于 App 已解析或提取文件正文。

## 从 Excel 或 Word 导入项目

打开「资料库 → 导入 Excel / Word」，可下载 Excel 或 Word 台账模板，每行填写一个项目。模板下载会打开保存窗口，完成后显示路径。填写项目名称和客户单位等字段，保存后点击「选择文件」，再用「上传并识别」检查来源、表头和项目预览。已有项目默认跳过。新建或更新以点击「确认导入」为准，导入结果可直接打开相关项目。

支持 .xlsx 工作表、.docx 表格及明确的正文标签。原件继续使用本机路径关联，源文件移走后可重新关联。单文件上限 10 MB，每表最多 500 条记录。

「设置与备份」支持导出完整备份、从完整备份文件夹或旧版 JSON 恢复，以及保存全部项目 Excel。恢复前会创建数据库副本。附件原件默认不包含。

台账格式导入还支持进展、金额及待办。已有项目默认仅补录有效的新明细，合同金额待确认。

## 本机登录和到期提醒

首次启动时打开登录页，点击「用户注册」创建本机账号。退出登录会锁定 App 工作区，数据文件仍由操作系统账户保护，未做磁盘加密。关闭窗口后后台仍运行，从菜单栏或托盘可重新打开。可在「设置与备份 → 系统通知」调整时间，默认 09:00。完全退出时暂停调度，下次启动检查漏掉的到期项。

## 本机 Mem0

在「设置与备份 → 本机记忆」添加、删除或停用通用跟进偏好。只保存用户主动填写的动作，按阶段和结果匹配，不自动读取项目正文或调用联网模型。Mac 安装包内置 Python 和 Mem0，安装后可直接使用。构建机需要 uv，构建阶段会准备 Python 3.12.13 和锁定的依赖。工作区里的现有偏好和启停设置继续沿用。

Windows 仍需用 Python 3.12 单独初始化环境。PowerShell 示例：

```powershell
$mem0Runtime = Join-Path $env:USERPROFILE '.local/share/yantai-mem0'
py -3.12 -m venv $mem0Runtime
& (Join-Path $mem0Runtime 'Scripts/python.exe') -m pip install mem0ai==2.2.1
```

安装后重新打开「本机记忆」。未安装环境时，App 仍提供规则建议与系统提醒。

## 邮箱验证和密码重设

已有本机账号可登录后打开「设置与备份 → 邮箱发信服务」。QQ 邮箱预填 `smtp.qq.com` 和 465（TLS）。填入完整的发件 QQ 邮箱地址及启用 SMTP 后生成的授权码，然后选择「验证并保存」。系统会加密保存授权码，保存成功后立即生效。随后打开「验证邮箱」完成绑定。

全新工作区首次注册前，可在工作区目录添加 `smtp.json`，Mac 默认是 `~/Library/Application Support/YantaiInk/`，Windows 默认是 `%APPDATA%\YantaiInk\`。已登录时可以从 App 菜单打开数据与备份目录；首次注册前可在 Finder 或资源管理器按以上路径打开。完成后彻底退出并重新打开 App。邮件服务商提供的设置示例：

```json
{
  "host": "smtp.example.com",
  "port": 465,
  "username": "sender@example.com",
  "password": "邮件服务商提供的应用密码",
  "from": "sender@example.com"
}
```

支持 465（TLS）和 587（STARTTLS）。使用服务商授权的发件地址。将配置保存在本机，Mac 可用 `chmod 600 smtp.json` 限制访问。构建前在仓库执行 `npm --prefix mac-app ci --omit=dev` 安装发信依赖。

旧账号登录后可以在「设置与备份 → 验证邮箱」补绑。在「忘记密码」中使用已经验证的邮箱重设密码。已有本机账号在 SMTP 尚未配置时仍可登录，首次注册须先配置 SMTP。登录和注册均要求图形随机校验码。验证码按请求用途绑定，10 分钟内有效，错误尝试次数和重发频率有限制。
