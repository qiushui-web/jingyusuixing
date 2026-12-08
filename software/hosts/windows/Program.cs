using System.Runtime.InteropServices;
using System.Diagnostics;

if (!OperatingSystem.IsWindows())
{
    Console.Error.WriteLine("此启动器需要 Windows。");
    return 2;
}

if (args.Length > 1 || (args.Length == 1 && args[0] != "--check"))
{
    Console.Error.WriteLine("用法：JingyuWindowsHost [--check]");
    return 2;
}

string[] settingNames = ["FINCLIP_WINDOWS_SDK_DIR", "FINCLIP_WINDOWS_DOMAIN", "FINCLIP_WINDOWS_SDK_KEY",
    "FINCLIP_WINDOWS_SDK_SECRET", "FINCLIP_WINDOWS_APP_ID"];
var settings = settingNames.ToDictionary(name => name, name => Environment.GetEnvironmentVariable(name)?.Trim() ?? "");
Environment.SetEnvironmentVariable("FINCLIP_WINDOWS_SDK_KEY", null);
Environment.SetEnvironmentVariable("FINCLIP_WINDOWS_SDK_SECRET", null);
bool checkOnly = args.Length == 1;
var requiredSettings = checkOnly ? settingNames.Take(1) : settingNames;
var missing = requiredSettings.Where(name => settings[name].Length == 0).ToArray();
if (missing.Length > 0)
{
    Console.Error.WriteLine("缺少配置项：" + string.Join("、", missing));
    return 2;
}

string sdkFolder = Path.GetFullPath(settings["FINCLIP_WINDOWS_SDK_DIR"]);
string runtimeFolder = Path.Combine(sdkFolder, "FinClip");
string library = Path.Combine(runtimeFolder, "FinClipSDKWrapper.dll");
string runtime = Path.Combine(runtimeFolder, "FinClip.exe");
if (!File.Exists(library) || !File.Exists(runtime))
{
    Console.Error.WriteLine("请在 SDK 根目录下准备 FinClip/FinClipSDKWrapper.dll 和 FinClip/FinClip.exe。");
    return 3;
}

try
{
    nint module = NativeLibrary.Load(library);
    NativeLibrary.SetDllImportResolver(typeof(FinClip).Assembly, (_, _, _) => module);
    foreach (string name in FinClip.RequiredExports)
        _ = NativeLibrary.GetExport(module, name);

    const string appStore = "jingyu";
    nint config = FinClip.finclip_create_params();
    if (config == nint.Zero)
    {
        Console.Error.WriteLine("SDK 无法创建配置。");
        return 4;
    }

    try
    {
        FinClip.Set(config, "exe_path", runtime);
        if (checkOnly)
        {
            Console.WriteLine("官方运行库、API 导出及参数创建和写入检查通过。");
            return 0;
        }
        FinClip.Set(config, "appkey", settings["FINCLIP_WINDOWS_SDK_KEY"]);
        FinClip.Set(config, "secret", settings["FINCLIP_WINDOWS_SDK_SECRET"]);
        FinClip.Set(config, "domain", settings["FINCLIP_WINDOWS_DOMAIN"]);
        int initialization = FinClip.finclip_init_with_config(appStore, config);
        Console.WriteLine($"SDK 初始化返回码 {initialization}");
        if (initialization != 0) return 4;
    }
    finally
    {
        FinClip.finclip_destroy_params(config);
    }

    string appId = settings["FINCLIP_WINDOWS_APP_ID"];
    int launch = FinClip.finclip_start_applet(appStore, appId);
    Console.WriteLine($"小程序启动返回码 {launch}");
    if (launch != 0) return 5;

    var launchDeadline = Stopwatch.StartNew();
    while (launchDeadline.Elapsed < TimeSpan.FromSeconds(30) && !FinClip.finclip_is_applet_open(appId))
        Thread.Sleep(200);
    if (!FinClip.finclip_is_applet_open(appId))
    {
        Console.Error.WriteLine("SDK 在 30 秒内未报告小程序打开。");
        FinClip.finclip_close_applet(appId);
        return 6;
    }

    Console.WriteLine("SDK 已报告小程序打开。请检查窗口中的景域随行首页。按 Enter 结束宿主。");
    Console.ReadLine();
    FinClip.finclip_close_applet(appId);
    return 0;
}
catch (Exception error) when (error is DllNotFoundException or BadImageFormatException or EntryPointNotFoundException)
{
    Console.Error.WriteLine("SDK 无法加载。请检查 SDK 架构、依赖和 API 版本。");
    return 3;
}
catch (InvalidOperationException error)
{
    Console.Error.WriteLine(error.Message);
    return 4;
}

internal static partial class FinClip
{
    public static readonly string[] RequiredExports = [
        nameof(finclip_create_params), nameof(finclip_params_set), nameof(finclip_destroy_params),
        nameof(finclip_init_with_config), nameof(finclip_start_applet), nameof(finclip_is_applet_open),
        nameof(finclip_close_applet)
    ];

    private const string Library = "FinClipSDKWrapper.dll";

    [LibraryImport(Library)]
    public static partial nint finclip_create_params();

    [LibraryImport(Library, StringMarshalling = StringMarshalling.Utf8)]
    private static partial int finclip_params_set(nint config, string key, string value);

    [LibraryImport(Library)]
    public static partial int finclip_destroy_params(nint config);

    [LibraryImport(Library, StringMarshalling = StringMarshalling.Utf8)]
    public static partial int finclip_init_with_config(string store, nint config);

    [LibraryImport(Library, StringMarshalling = StringMarshalling.Utf8)]
    public static partial int finclip_start_applet(string store, string appId);

    [LibraryImport(Library, StringMarshalling = StringMarshalling.Utf8)]
    [return: MarshalAs(UnmanagedType.I1)]
    public static partial bool finclip_is_applet_open(string appId);

    [LibraryImport(Library, StringMarshalling = StringMarshalling.Utf8)]
    public static partial int finclip_close_applet(string appId);

    public static void Set(nint config, string key, string value)
    {
        int result = finclip_params_set(config, key, value);
        if (result != 0)
            throw new InvalidOperationException($"SDK 拒绝配置项 {key}，返回码 {result}。");
    }
}
