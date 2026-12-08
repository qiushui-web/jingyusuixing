# 景域随行 Windows 宿主

启动器按 FinClip Windows SDK 的公开接口加载运行库、初始化应用并请求启动景域随行。已用官方 Windows x64 SDK 1.7.5 验证动态库加载、所需 API 导出、参数创建和写入。应用窗口启动、原生能力和独立分发还需要对应项目的绑定、凭据及适用许可。

## 准备

1. 在官方下载中心选择 Windows SDK 的 64 bit 版本，保留解压目录结构。1.7.5 的 `FinClipSDKWrapper.dll` 和 `FinClip.exe` 均位于 `FinClip/` 内。 [官方下载中心](https://www.finclip.com/downloads/?activeTab=sdk)
2. 在 FinClip 开发中心的「应用管理」核对 Windows 宿主的 Bundle ID（Application ID）。在对应应用中读取 `API SERVER`、`SDK KEY` 与 `SDK SECRET`，并确认「关联小程序」里有景域随行。启动器使用该小程序在 FinClip 平台上的 App ID。 [应用管理官方说明](https://www.finclip.com/mop/document/zh/introduce/cloud/accessguide_zh/yingyongguanli/yingyong_kaifa.html)
3. 已编译启动器需要 Windows x64 版 .NET 10 Runtime。从源码构建需要 .NET 10 SDK。

在启动器所在终端设定以下进程级环境变量。凭据从私有配置或凭据管理器注入。

| 变量 | 内容 |
| --- | --- |
| `FINCLIP_WINDOWS_SDK_DIR` | 官方 SDK 的解压根目录 |
| `FINCLIP_WINDOWS_DOMAIN` | FinClip 提供的服务域名 |
| `FINCLIP_WINDOWS_APP_ID` | 已绑定的景域随行小程序 App ID |
| `FINCLIP_WINDOWS_SDK_KEY` | 此应用的 SDK KEY |
| `FINCLIP_WINDOWS_SDK_SECRET` | 此应用的 SDK SECRET |

## 构建与验收

```powershell
dotnet publish .\JingyuWindowsHost.csproj --configuration Release --runtime win-x64 --self-contained false --output .\bin\win-x64
.\bin\win-x64\JingyuWindowsHost.exe --check
.\bin\win-x64\JingyuWindowsHost.exe
```

`--check` 只需配置 `FINCLIP_WINDOWS_SDK_DIR`，会检查运行库位置、API 导出和参数调用。正式启动时设置表内全部环境变量。SDK 报告应用打开后，确认应用窗口显示景域随行并操作首页。运营演示同时运行源码包中的本机后端。依次验收首次与再次启动、小程序导航和原生能力。退出终端前清理进程级凭据。

Windows 1.7.5 的公开头文件未列出接受本地小程序包路径的启动接口，当前启动器使用绑定应用的 App ID。窗口首次断网启动需按厂商支持方式另行验收。`景域随行-小程序编译包.zip` 可作为后续集成输入。Android、iOS 和许可条件见源码包中的兼容矩阵。

[FinClip Windows SDK 集成说明](https://www.finclip.com/mop/document/zh/runtime-sdk/windows/windows-integrate.html) · [官方 Windows 示例](https://github.com/finogeeks/finclip-desktop-demo)
