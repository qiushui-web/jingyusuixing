# 景域随行完善方案与维护手册

## 源码与运行关系

| 入口 | 读取内容 | 验收方式 |
| --- | --- | --- |
| FinClip Studio | 导入 `miniprogram`，从 `app.json` 加载页面和组件 | 编译后检查首页、导览、发现、两种详情和运营点位页 |
| 阿里云 ECS | Nginx 转发 `/finclip-api/` 至 Node 服务，Node 从相邻小程序目录读取景区数据 | 检查健康接口和公开业务请求，下载体验包核对 SHA-256 |
| Windows 启动器 | `hosts/windows` 通过 FinClip Windows SDK 和 App ID 启动已绑定的小程序 | 先执行 `--check`，再打开业务窗口完成首页、导航和语音验收 |
| 本地开发数据 | `backend/.local` 保存开发配置、SQLite 和上传文件 | 用独立测试数据库跑回归，生产数据由 ECS 服务目录维护 |

## 页面与语音

1. 所有同时包含原生地图与示意图的页面调用 `supportsNativeMap()`。Studio 走示意图。iOS、Android 使用已配置的宿主地图。验收时从首页进入导览，切换路线、筛选并点击站点，再查看发现、景点详情、地点详情和运营点位。
2. 语音以 120 字为上限分段，首段准备好后启动播放器，其余按顺序准备。缓存按合成服务、文本、音色、语速和音量区分。切换音色后分别试听，确认缓存命中时仍使用当前音色。触发新播报或离开页面时，确认旧段停止且后续段不会串入。
3. 真机分别以正常网络、弱网和拒绝定位做复测。记录设备、宿主版本、地图瓦片是否出图、点位反馈和语音播放事件耗时。真机体验以实际设备结果为准。

## 从源码生成体验包

需要 Node.js 22.13 或更新版本、Python 3 和 `tar`。如需生成 Windows 包，准备 .NET 10 SDK。以下命令在源码根目录运行。目标目录应为尚未创建的新目录。

```powershell
npm ci --prefix backend
node --test tests/*.test.cjs
node deploy/package-ecs.cjs ../release-local '' '' '' 'E:\下载\景域随行-Android-演示版.apk'
```

传入 Android APK 后，发布包会同时包含 `/finclip/android/` 下载说明页和 Android 安装包。面向手机用户分享该页面地址，微信内置浏览器会提示切换到系统浏览器。APK 下载响应使用 Android 安装包 MIME 类型、附件文件名和 Nginx 静态文件断点传输。

只发布 APK 下载页面时，不需要重启后端。把服务器部署包和《景域随行-Android下载发布脚本.sh》传到 ECS 后，执行：

```bash
bash 景域随行-Android下载发布脚本.sh 20261206-android-download /tmp/景域随行-服务器部署包.tar.gz <APK的SHA256>
```

完整交付可传入已安装的官方编译器模块和 Windows 发布目录。编译器直接读取生成体验包所用的源码目录。

```powershell
dotnet publish hosts/windows/JingyuWindowsHost.csproj -c Release -r win-x64 --self-contained false -o ../windows-publish
node deploy/package-ecs.cjs ../release-complete <编译器模块路径> ../windows-publish
```

竞赛方要求附专用说明时，将已经核对版本的文档目录作为第四个位置参数传入。打包脚本读取该目录中的《项目需求与执行指令》《评委运行说明》《兼容矩阵与验收记录》和《逐页验收台账》。旧版文档留在原交付档案。所有 ZIP 的中文文件名使用 UTF-8，运行数据、私有项目配置和依赖缓存排除在源码包外。

## 发布与回滚

1. 客户端改动先编译、做 Studio 冒烟和真机抽查。确认体验包、服务器包中相关小程序文件一致，验证 `SHA256SUMS.txt`。
2. 纯客户端更新可以按当前 Nginx 下载路径替换体验 ZIP。先保留旧 ZIP 并核对待替换文件的 SHA-256，再在同一目录原子切换。发布后从公网重新下载，对比完整 ZIP 的 SHA-256，另测 API 健康接口。
3. 服务端代码变更使用服务器部署包。保留上次可用包、服务配置和 Nginx 配置作为回滚输入，再按 `deploy-ecs.sh` 切换版本。健康检查失败时用 `rollback-ecs.sh` 恢复。生产数据库和密钥由服务目录管理。
4. 公网体验 ZIP 供 Studio 用户导入。安装到手机宿主、FinClip 平台发布及 Windows App ID 更新分别通过相应平台和宿主验收。

## 日常目录管理

版本历史维护 `miniprogram`、`backend`、`deploy`、`hosts` 和 `tests`。把已生成的发布包留在源码目录之外，`backend/node_modules` 和 Windows 的 `bin/obj` 随构建生成。历史截图和验收记录放在 `evidence`。删除旧构建前先核对是否有旧启动脚本仍引用该路径。
