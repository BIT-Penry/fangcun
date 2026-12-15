using namespace System.Windows.Automation

$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'Preview only runs on a fresh GitHub-hosted Windows desktop.'
}
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing, System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class PreviewWindow {
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr dc, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@

function Wait-FangcunControl([string]$name) {
    $condition = [PropertyCondition]::new([AutomationElement]::NameProperty, $name)
    for ($i = 0; $i -lt 60; $i++) {
        $element = $window.FindFirst([TreeScope]::Descendants, $condition)
        if ($element) { return $element }
        Start-Sleep -Milliseconds 250
    }
    throw "Missing control: $name"
}

function Invoke-FangcunControl([string]$name) {
    $element = Wait-FangcunControl $name
    $pattern = $null
    # WebView2 exposes aria-pressed buttons such as the translation engine as toggles.
    if ($element.TryGetCurrentPattern([InvokePattern]::Pattern, [ref]$pattern)) {
        $pattern.Invoke()
    } elseif ($element.TryGetCurrentPattern([TogglePattern]::Pattern, [ref]$pattern)) {
        $pattern.Toggle()
    } else {
        throw "Cannot activate control: $name"
    }
}

function Save-FangcunWindow([string]$name) {
    # Wait for the guide and sidebar transitions, then capture only the app.
    Start-Sleep -Milliseconds 450
    $rect = $window.Current.BoundingRectangle
    $image = [Drawing.Bitmap]::new([int]$rect.Width, [int]$rect.Height)
    try {
        $graphics = [Drawing.Graphics]::FromImage($image)
        $dc = $graphics.GetHdc()
        try {
            if (![PreviewWindow]::PrintWindow($handle, $dc, 2)) { throw 'PrintWindow failed' }
        } finally {
            $graphics.ReleaseHdc($dc)
            $graphics.Dispose()
        }
        $image.Save("$outputDir\$name.png", [Drawing.Imaging.ImageFormat]::Png)
    } finally {
        $image.Dispose()
    }
}

$outputDir = (New-Item -ItemType Directory -Force -Path 'output/playwright/windows').FullName
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--force-renderer-accessibility'
$app = Start-Process "$env:RUNNER_TEMP\Fangcun\fangcun.exe" -PassThru
try {
    for ($i = 0; $i -lt 60; $i++) {
        $app.Refresh()
        if ($app.HasExited) { throw "Fangcun exited ($($app.ExitCode))" }
        $handle = $app.MainWindowHandle
        if ($handle -ne [IntPtr]::Zero) { break }
        Start-Sleep -Milliseconds 250
    }
    if ($handle -eq [IntPtr]::Zero) { throw 'Fangcun window did not appear' }
    $window = [AutomationElement]::FromHandle($handle)
    # Keep the pointer off the tool tiles so hover hints do not cover the preview.
    [Windows.Forms.Cursor]::Position = [Drawing.Point]::new(2, 2)
    Invoke-FangcunControl '跳过'
    $null = Wait-FangcunControl '添加资料'
    Save-FangcunWindow '01-home'
    Invoke-FangcunControl '书签'
    $null = Wait-FangcunControl '这里还没有书签'
    Save-FangcunWindow '02-bookmarks'
    Invoke-FangcunControl '工具箱'
    Invoke-FangcunControl '跳过'
    $null = Wait-FangcunControl '搜索工具'
    Save-FangcunWindow '03-tools'
    if ([PreviewWindow]::GetForegroundWindow() -ne $handle) { throw 'Fangcun lost focus' }
    [Windows.Forms.SendKeys]::SendWait('^k')
    $inputBox = Wait-FangcunControl '搜索方寸'
    $inputBox.GetCurrentPattern([ValuePattern]::Pattern).SetValue('颜色')
    $null = Wait-FangcunControl '打开工具 颜色工具'
    Save-FangcunWindow '04-search'

    Invoke-FangcunControl '关闭搜索'
    Invoke-FangcunControl '打开二维码'
    $qr = Wait-FangcunControl '二维码内容'
    $qr.GetCurrentPattern([ValuePattern]::Pattern).SetValue('方寸 Windows 预览')
    $null = Wait-FangcunControl '生成的二维码'
    Save-FangcunWindow '05-qr'

    Invoke-FangcunControl '工具箱'
    Invoke-FangcunControl '打开翻译'
    Invoke-FangcunControl '跳过'
    Invoke-FangcunControl '有道极速'
    $null = Wait-FangcunControl '无需 API Key'
    Save-FangcunWindow '06-translation'

    Invoke-FangcunControl '设置'
    $null = Wait-FangcunControl '默认浏览器'
    Save-FangcunWindow '07-settings'
    Invoke-FangcunControl '智能服务'
    Invoke-FangcunControl '跳过'
    $null = Wait-FangcunControl '尚未配置 AI 服务'
    Save-FangcunWindow '08-ai'
} catch {
    if ($window -and !$app.HasExited) { Save-FangcunWindow 'failure' }
    throw
} finally {
    if (!$app.HasExited) { $app.Kill() }
}
