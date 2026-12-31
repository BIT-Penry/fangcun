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
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(IntPtr className, string title);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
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
    } elseif ($name -like '更多操作 *' -and $element.TryGetCurrentPattern([ExpandCollapsePattern]::Pattern, [ref]$pattern)) {
        # WebView2 may expose an aria-expanded menu trigger only as ExpandCollapse.
        $state = $pattern.Current.ExpandCollapseState
        if ($state -ne [ExpandCollapseState]::Collapsed) { throw "Expected a closed menu: $name ($state)" }
        $pattern.Expand()
    } else {
        $available = ($element.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }) -join ', '
        throw "Cannot activate control: $name ($available)"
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

function Select-SampleText([string]$name) {
    $rect = (Wait-FangcunControl $name).Current.BoundingRectangle
    if ([PreviewWindow]::GetForegroundWindow() -ne $fixture.MainWindowHandle) { throw 'Fixture lost focus' }
    $y = [int]($rect.Top + $rect.Height / 2)
    # The first ten pixels are WPF padding. Begin inside the editor, after the text.
    [Windows.Forms.Cursor]::Position = [Drawing.Point]::new([int]$rect.Left + 220, $y)
    Start-Sleep -Milliseconds 120
    [PreviewWindow]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
    try {
        Start-Sleep -Milliseconds 180
        foreach ($offset in 175, 130, 85, 40, 12) {
            [Windows.Forms.Cursor]::Position = [Drawing.Point]::new([int]$rect.Left + $offset, $y)
            [PreviewWindow]::mouse_event(1, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 75
        }
    } finally {
        [PreviewWindow]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
    }
}

function Click-SelectionControl([string]$name) {
    $rect = (Wait-FangcunControl $name).Current.BoundingRectangle
    $point = [Drawing.Point]::new([int]($rect.Left + $rect.Width / 2), [int]($rect.Top + $rect.Height / 2))
    if (!$window.Current.BoundingRectangle.Contains($point.X, $point.Y)) { throw 'Button outside selection window' }
    [Windows.Forms.Cursor]::Position = $point
    Start-Sleep -Milliseconds 90
    [PreviewWindow]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
    try {
        Start-Sleep -Milliseconds 120
    } finally {
        [PreviewWindow]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
    }
    [Windows.Forms.Cursor]::Position = [Drawing.Point]::new(2, 2)
}

function Get-SelectionWindow {
    $hwnd = [PreviewWindow]::FindWindow([IntPtr]::Zero, '方寸 · 划词浮条')
    if ($hwnd -eq [IntPtr]::Zero -or ![PreviewWindow]::IsWindowVisible($hwnd)) { return [IntPtr]::Zero }
    [uint32]$owner = 0
    $null = [PreviewWindow]::GetWindowThreadProcessId($hwnd, [ref]$owner)
    if ($owner -ne $app.Id) { throw 'Unexpected selection window owner' }
    return $hwnd
}

function Wait-SelectionWindow {
    for ($i = 0; $i -lt 60; $i++) {
        $hwnd = Get-SelectionWindow
        if ($hwnd -ne [IntPtr]::Zero) { return $hwnd }
        Start-Sleep -Milliseconds 200
    }
    throw 'No visible selection window'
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

    # This fixture edits only the freshly installed, hosted preview and its synthetic clipboard.
    if ($env:GITHUB_ACTIONS -eq 'true') {
        . "$PSScriptRoot\windows-product-fixture.ps1"
    }

    # Exercise both reminder surfaces without enabling the public feed.
    Invoke-FangcunControl '打开额度重置提醒'
    $null = Wait-FangcunControl '开启自动检查'
    Invoke-FangcunControl '提醒历史'
    $null = Wait-FangcunControl '全部标为已读'
    Invoke-FangcunControl '关闭历史'
    Invoke-FangcunControl '提醒设置'
    $null = Wait-FangcunControl '试听提示音'
    Invoke-FangcunControl '关闭设置'
    Invoke-FangcunControl '测试提醒'
    Invoke-FangcunControl '测试桌面浮窗'
    $null = Wait-FangcunControl '测试浮窗已显示，60 秒后自动关闭'
    $notice = [PreviewWindow]::FindWindow([IntPtr]::Zero, '方寸 · 额度重置提醒')
    if (![PreviewWindow]::IsWindowVisible($notice)) { throw 'Missing desktop reminder' }
    if ([PreviewWindow]::GetForegroundWindow() -ne $handle) { throw 'Reminder stole focus' }
    Invoke-FangcunControl '返回工具箱'
    $null = Wait-FangcunControl '搜索工具'
    $window = [AutomationElement]::FromHandle($notice)
    Invoke-FangcunControl '查看'
    $window = [AutomationElement]::FromHandle($handle)
    $null = Wait-FangcunControl '仅检查一次'
    Invoke-FangcunControl '返回工具箱'
    $null = Wait-FangcunControl '搜索工具'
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
    $beforeQrCopy = [PreviewWindow]::GetClipboardSequenceNumber()
    Invoke-FangcunControl '复制图片'
    $null = Wait-FangcunControl '已复制'
    if ([PreviewWindow]::GetClipboardSequenceNumber() -eq $beforeQrCopy -or
        ![Windows.Forms.Clipboard]::ContainsImage()) { throw 'QR image did not reach the clipboard' }

    Invoke-FangcunControl '工具箱'
    Invoke-FangcunControl '打开翻译'
    Invoke-FangcunControl '跳过'
    Invoke-FangcunControl '有道极速'
    $null = Wait-FangcunControl '无需 API Key'
    Save-FangcunWindow '06-translation'
    Invoke-FangcunControl '划词设置'
    Invoke-FangcunControl '开启划词快捷键'
    $null = Wait-FangcunControl '关闭划词快捷键'
    Invoke-FangcunControl '启用划词浮条'
    Start-Sleep -Milliseconds 650
    Save-FangcunWindow '09-selection-settings'

    Invoke-FangcunControl '设置'
    $null = Wait-FangcunControl '默认浏览器'
    Save-FangcunWindow '07-settings'
    Invoke-FangcunControl '智能服务'
    Invoke-FangcunControl '跳过'
    $null = Wait-FangcunControl '尚未配置 AI 服务'
    Save-FangcunWindow '08-ai'
    if ($env:GITHUB_ACTIONS -eq 'true') { Test-FangcunHttpGuidance }

    $mainHandle = $handle
    $fixture = Start-Process powershell.exe -NoNewWindow -PassThru -ArgumentList '-NoProfile', '-STA', '-File', "$PSScriptRoot\windows-selection-fixture.ps1"
    for ($i = 0; $i -lt 60; $i++) {
        $fixture.Refresh()
        if ($fixture.HasExited) { throw 'Fixture exited early' }
        if ($fixture.MainWindowHandle -ne [IntPtr]::Zero) { break }
        Start-Sleep -Milliseconds 200
    }
    $window = [AutomationElement]::FromHandle($fixture.MainWindowHandle)
    Start-Sleep -Milliseconds 500
    $clipboard = [PreviewWindow]::GetClipboardSequenceNumber()
    if ((Get-SelectionWindow) -ne [IntPtr]::Zero) { throw 'Selection visible before drag' }
    Select-SampleText 'Password field'
    Start-Sleep -Milliseconds 850
    if (![AutomationElement]::FocusedElement.Current.IsPassword) { throw 'Password field did not receive focus' }
    if ((Get-SelectionWindow) -ne [IntPtr]::Zero) { throw 'Unexpected bar for password field' }
    Write-Host 'Password exclusion passed'
    Select-SampleText 'Sample text'
    Start-Sleep -Milliseconds 250
    $sample = Wait-FangcunControl 'Sample text'
    $ranges = $sample.GetCurrentPattern([TextPattern]::Pattern).GetSelection()
    if ($ranges.Length -ne 1) { throw "Expected one sample selection, got $($ranges.Length)" }
    $length = $ranges[0].GetText(-1).Trim().Length
    if ($ranges[0].GetText(-1).Trim() -ne '方寸划词测试') { throw "Incomplete sample selection ($length characters)" }
    Write-Host 'External UI Automation text selection confirmed'
    $handle = Wait-SelectionWindow
    $window = [AutomationElement]::FromHandle($handle)
    $null = Wait-FangcunControl '查词'
    Save-FangcunWindow '10-selection-pill'
    if ([PreviewWindow]::GetForegroundWindow() -ne $fixture.MainWindowHandle) { throw 'Selection stole focus' }

    # Same-language fast translation returns locally, without depending on a network provider.
    Click-SelectionControl '翻译'
    $null = Wait-FangcunControl '复制译文'
    $null = Wait-FangcunControl '方寸划词测试'
    Save-FangcunWindow '11-selection-result'
    $beforeClose = [PreviewWindow]::GetForegroundWindow()
    Write-Host "Focused after translation: source=$($beforeClose -eq $fixture.MainWindowHandle) bar=$($beforeClose -eq $handle) main=$($beforeClose -eq $mainHandle)"
    Click-SelectionControl '关闭浮条'
    Start-Sleep -Milliseconds 500
    if ([PreviewWindow]::IsWindowVisible($handle)) { throw 'Selection did not close' }
    $afterClose = [PreviewWindow]::GetForegroundWindow()
    if ($afterClose -ne $fixture.MainWindowHandle) { throw "Fixture lost focus after close: bar=$($afterClose -eq $handle) main=$($afterClose -eq $mainHandle)" }
    Write-Host 'Selection dismissed, source still focused'
    [Windows.Forms.SendKeys]::SendWait('^a')
    Start-Sleep -Milliseconds 200
    [Windows.Forms.SendKeys]::SendWait('^%t')
    $handle = Wait-SelectionWindow
    $window = [AutomationElement]::FromHandle($handle)
    $null = Wait-FangcunControl '复制译文'
    $null = Wait-FangcunControl '方寸划词测试'
    if ([PreviewWindow]::GetClipboardSequenceNumber() -ne $clipboard) { throw 'Clipboard changed' }
    Write-Host 'Mouse selection, source focus, translation result, dismissal, Ctrl+Alt+T and clipboard preservation passed'

    # Only [readers] preview commits send the fixed public English sample to the live service.
    if ($env:FANGCUN_TEST_READERS -eq 'true') {
        Click-SelectionControl '关闭浮条'
        $fixture.Kill()
        $fixture = $null
        $handle = $mainHandle
        $window = [AutomationElement]::FromHandle($handle)
        . "$PSScriptRoot\windows-readers.ps1"
    }
} catch {
    if ($fixture -and !$fixture.HasExited -and $handle -eq $mainHandle) {
        $handle = $fixture.MainWindowHandle
        $window = [AutomationElement]::FromHandle($handle)
    }
    if ($window -and !$app.HasExited) { Save-FangcunWindow 'failure' }
    throw
} finally {
    if ($fixture -and !$fixture.HasExited) { $fixture.Kill() }
    if (!$app.HasExited) { $app.Kill() }
}
