using namespace System.Windows.Automation

# Optional live check after windows-preview.ps1 has enabled Youdao and tested the local fixture.
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$app) { throw 'Preview runner required' }
$sampleText = 'The sun rises in the east. It sets in the west.'
$sampleHtml = "$env:RUNNER_TEMP\fangcun-reading.html"
$samplePdf = "$PSScriptRoot\fangcun-reading.pdf"
@"
<!doctype html><html lang="en"><meta charset="utf-8"><title>Fangcun Reading Test</title>
<body style="margin:8%; color:#656660; font:14px Arial">
<b>READING SAMPLE &nbsp; / &nbsp; ENGLISH</b><hr>
<p style="font:28px 'Times New Roman';color:#00775a">$sampleText</p></body></html>
"@ | Set-Content -Encoding UTF8 $sampleHtml

# Only the sample is teal. Locate the actual rendered line without assuming a viewer zoom,
# toolbar height or working accessibility API (the latter is what we want to test).
Add-Type -ReferencedAssemblies System.Drawing @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
public static class ReaderCheck {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int mode);
    public static Rectangle Locate(Bitmap image) {
        int left = image.Width, right = 0, top = image.Height, bottom = 0;
        for (int y = 100; y < image.Height - 30; y++) {
            int hits = 0, x0 = image.Width, x1 = 0;
            for (int x = 0; x < image.Width; x++) {
                Color c = image.GetPixel(x,y);
                if (c.R < 70 && c.G >= 110 && c.G < 162 && c.G-c.B >= 15 && c.G-c.B <= 40) {
                    hits++; x0 = Math.Min(x0,x); x1 = x;
                }
            }
            if (hits < 8 || x1-x0 < 145) continue;
            if (y-bottom > 6 && right > 0) break;
            top = Math.Min(top,y); bottom = y;
            left = Math.Min(left,x0); right = Math.Max(right,x1);
        }
        return Rectangle.FromLTRB(left,top,right+1,bottom+1);
    }
}
'@

function Test-ReaderFocus {
    $front = [PreviewWindow]::GetForegroundWindow()
    if ($front -eq $readerHandle) { return $true }
    # SumatraPDF's document frame and its .NET MainWindowHandle can be different windows.
    if ($name -ne 'sumatra' -or $front -eq [IntPtr]::Zero) { return $false }
    [uint32]$owner = 0
    $null = [PreviewWindow]::GetWindowThreadProcessId($front, [ref]$owner)
    return $owner -eq $reader.Id
}

function Get-ReaderCapture([string]$file) {
    if (!(Test-ReaderFocus) -and [PreviewWindow]::GetForegroundWindow() -ne (Get-SelectionWindow)) {
        throw 'Unexpected foreground'
    }
    $bounds = [AutomationElement]::FromHandle($readerHandle).Current.BoundingRectangle
    $r = [Drawing.Rectangle]::Intersect([Windows.Forms.Screen]::PrimaryScreen.WorkingArea,
        [Drawing.Rectangle]::new($bounds.X, $bounds.Y, $bounds.Width, $bounds.Height))
    $bmp = [Drawing.Bitmap]::new($r.Width,$r.Height)
    $g = [Drawing.Graphics]::FromImage($bmp)
    try {
        $g.CopyFromScreen($r.Location,[Drawing.Point]::Empty,$r.Size)
        if ($file) {
            $bmp.Save("$outputDir\$file.png", [Drawing.Imaging.ImageFormat]::Png)
        } else {
            $line = [ReaderCheck]::Locate($bmp)
            $line.Offset($r.Location)
            return $line
        }
    } finally { $g.Dispose(); $bmp.Dispose() }
}

function Select-ReaderLine($line) {
    if (!(Test-ReaderFocus)) { throw 'Reader not focused' }
    $y = [int]($line.Top + $line.Height / 2)
    $start = $line.Right
    $end = $line.Left - 5
    if ($name -in 'edge-pdf', 'sumatra') {
        # Start on the first glyph and drag forward through the last punctuation mark.
        $start = $line.Left + 1
        $end = $line.Right + 12
    }
    [Windows.Forms.Cursor]::Position = [Drawing.Point]::new($start, $y)
    Start-Sleep -Milliseconds 120
    [PreviewWindow]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
    try {
        Start-Sleep -Milliseconds 120
        for ($i = 1; $i -le 36; $i++) {
            $x = $start + [int](($end - $start) * $i / 36)
            [Windows.Forms.Cursor]::Position = [Drawing.Point]::new($x, $y)
            [PreviewWindow]::mouse_event(1, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 32
        }
        # Give PDF viewers time to update the selection before releasing the mouse.
        Start-Sleep -Milliseconds 250
        if ($name -eq 'sumatra') { Get-ReaderCapture "$name-drag-$attempt" }
    } finally { [PreviewWindow]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero) }
}

function Test-Reader([string]$name, [string]$exe, [string]$file) {
    $stage = 'launch'
    $readerHandle = [IntPtr]::Zero
    $handle = [IntPtr]::Zero
    $mode = 'drag'
    try {
        $item = Get-Item $exe
        Write-Host "READER $name version=$($item.VersionInfo.ProductVersion)"
        if ($name -eq 'sumatra') {
            $arguments = @('"' + $file + '"')
        } else {
            $arguments = @('--no-first-run','--no-default-browser-check','--start-maximized','--new-window',
                "--user-data-dir=$env:RUNNER_TEMP\profile-$name",([uri]$file).AbsoluteUri)
        }
        $process = Start-Process -FilePath $item.FullName -ArgumentList $arguments -PassThru
        $reader = $null
        for ($i = 0; $i -lt 100; $i++) {
            Start-Sleep -Milliseconds 300
            if ($i -eq 50 -and $name -ne 'sumatra') {
                # The first start of a fresh browser profile may not open the
                # requested page. Retry only this local fixture, in that profile.
                Write-Host "READER $name waiting for the sample title, reopening the local page"
                $null = Start-Process -FilePath $item.FullName -ArgumentList $arguments -PassThru
            }
            if ($name -eq 'sumatra') {
                # The portable viewer can show only its app name in the window title.
                $process.Refresh()
                if ($process.MainWindowHandle -ne [IntPtr]::Zero) { $reader = $process }
            } else {
                $reader = Get-Process -Name $item.BaseName -ErrorAction SilentlyContinue |
                    Where-Object { $_.MainWindowTitle -match 'fangcun[ -]reading' } | Select-Object -First 1
            }
            if ($reader) { break }
        }
        if (!$reader) { throw 'Sample window did not open' }
        $readerHandle = $reader.MainWindowHandle
        $null = [ReaderCheck]::ShowWindow($readerHandle,3)
        $null = [ReaderCheck]::SetForegroundWindow($readerHandle)
        Start-Sleep -Milliseconds 1500
        if ($name -eq 'sumatra') { Get-ReaderCapture "$name-open" }
        $stage = 'locate'
        for ($i = 0; $i -lt 60; $i++) {
            $line = Get-ReaderCapture
            if ($line.Width -gt 200 -and $line.Height -ge 5) { break }
            Start-Sleep -Milliseconds 500
        }
        if ($line.Width -lt 200 -or $line.Height -lt 5) { throw 'Sample line not visible' }
        $stage = 'selection'
        $sentinel = '方寸 · Keep existing text'
        [Windows.Forms.Clipboard]::SetText($sentinel)
        $sequence = [PreviewWindow]::GetClipboardSequenceNumber()
        for ($attempt = 1; $attempt -le 2; $attempt++) {
            if ($attempt -eq 2) {
                Write-Host "READER $name no bar on first drag, reselecting"
                $mode = 'second-drag'
                if (!(Test-ReaderFocus)) { throw 'Lost source focus' }
                [Windows.Forms.Cursor]::Position = [Drawing.Point]::new(($line.Right + 22), $line.Top)
                [PreviewWindow]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
                Start-Sleep -Milliseconds 110
                [PreviewWindow]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
                Start-Sleep -Milliseconds 650
            }
            Select-ReaderLine $line
            Start-Sleep -Milliseconds 2000
            Get-ReaderCapture "$name-selected-$attempt"
            $handle = Get-SelectionWindow
            $changed = $sequence -ne [PreviewWindow]::GetClipboardSequenceNumber()
            $preserved = [Windows.Forms.Clipboard]::GetText() -ceq $sentinel
            Write-Host "READER $name changed=$changed restored=$preserved"
            if (!$preserved) { throw 'Previous clipboard text was lost' }
            if ($changed -and $name -notin 'edge-pdf','sumatra') { throw 'Unexpected clipboard write' }
            if ($handle -ne [IntPtr]::Zero) { break }
        }
        if ($handle -eq [IntPtr]::Zero) {
            if (!(Test-ReaderFocus)) { throw 'Lost source focus' }
            $mode = 'shortcut'
            Write-Host "READER $name no mouse bar, trying shortcut"
            [Windows.Forms.SendKeys]::SendWait('^%t')
            $handle = Wait-SelectionWindow
        }
        $window = [AutomationElement]::FromHandle($handle)
        Start-Sleep -Milliseconds 450
        if ($mode -ne 'shortcut') {
            Click-SelectionControl '翻译'
        } elseif ($window.FindFirst([TreeScope]::Descendants, [PropertyCondition]::new([AutomationElement]::NameProperty, '粘贴并翻译'))) {
            # Manual fallback is a separate diagnostic. Never count it as direct selection.
            Get-ReaderCapture "$name-no-selection"
            $stage = 'manual copy'
            Click-SelectionControl '关闭浮条'
            Start-Sleep -Milliseconds 550
            if (!(Test-ReaderFocus)) { throw 'Lost source focus' }
            $before = [PreviewWindow]::GetClipboardSequenceNumber()
            [Windows.Forms.SendKeys]::SendWait('^c')
            Start-Sleep -Milliseconds 500
            if ([PreviewWindow]::GetClipboardSequenceNumber() -eq $before -or
                [Windows.Forms.Clipboard]::GetText().Trim() -cne $sampleText) { throw 'Copy did not match the public sample' }
            $mode = 'manual-paste'
            [Windows.Forms.SendKeys]::SendWait('^%t')
            $handle = Wait-SelectionWindow
            $window = [AutomationElement]::FromHandle($handle)
            Start-Sleep -Milliseconds 550
            Click-SelectionControl '手动粘贴选区'
            Start-Sleep -Milliseconds 180
            if ([PreviewWindow]::GetForegroundWindow() -ne $handle) { throw 'Paste field not focused' }
            [Windows.Forms.SendKeys]::SendWait('^v')
        }
        $stage = 'live translation'
        $null = Wait-FangcunControl '复制译文'
        Start-Sleep -Milliseconds 450
        $stage = 'read source'
        Click-SelectionControl '原文'
        $null = Wait-FangcunControl '收起原文'
        Start-Sleep -Milliseconds 450
        $textType = [PropertyCondition]::new([AutomationElement]::ControlTypeProperty, [ControlType]::Text)
        $visible = $window.FindAll([TreeScope]::Descendants, $textType) | ForEach-Object { $_.Current.Name }
        $words = ($visible -join ' ') -replace '\s+', ' '
        $zh = ($visible | Where-Object { $_ -match '太阳|日出|日落' }) -join ' '
        Write-Host "READER $name mode=$mode fullSource=$($words.Contains($sampleText)) result=$zh"
        Get-ReaderCapture "$name-result"
        if (!$words.Contains($sampleText)) {
            # On the disposable test desktop only, compare the viewer's own copy with its UIA range.
            # Record only a boolean, and only after the translation is finished.
            if (Test-ReaderFocus) {
                $before = [PreviewWindow]::GetClipboardSequenceNumber()
                [Windows.Forms.SendKeys]::SendWait('^c')
                Start-Sleep -Milliseconds 500
                if ([PreviewWindow]::GetClipboardSequenceNumber() -ne $before) {
                    Write-Host "READER $name viewerCopiedFullSample=$([Windows.Forms.Clipboard]::GetText().Trim() -ceq $sampleText)"
                }
            }
            throw 'Source did not match the two sentences'
        }
        if ($zh -notmatch '东' -or $zh -notmatch '西') { throw 'Chinese translation needs inspection' }
        if ($mode -ne 'drag') { throw "First drag failed, recovered with $mode" }
        Write-Host "READER $name PASS $mode"
        if ($name -in 'edge-pdf','sumatra') {
            $stage = 'shortcut'
            Save-FangcunWindow "$name-card"
            Click-SelectionControl '关闭浮条'
            Start-Sleep -Milliseconds 550
            if (!(Test-ReaderFocus)) { throw 'Lost focus after translation' }
            $before = [PreviewWindow]::GetClipboardSequenceNumber()
            [Windows.Forms.SendKeys]::SendWait('^%t')
            $handle = Wait-SelectionWindow
            $window = [AutomationElement]::FromHandle($handle)
            $focus = [AutomationElement]::FocusedElement.Current
            Write-Host "READER $name shortcut $($focus.ControlType.ProgrammaticName) $($focus.ClassName) $($focus.AutomationId) copied=$($before -ne [PreviewWindow]::GetClipboardSequenceNumber())"
            $null = Wait-FangcunControl '复制译文'
            Start-Sleep -Milliseconds 450
            Click-SelectionControl '原文'
            $null = Wait-FangcunControl $sampleText
            if ([Windows.Forms.Clipboard]::GetText() -cne $sentinel) { throw 'Shortcut changed clipboard content' }
            Get-ReaderCapture "$name-shortcut"
            Write-Host "READER $name PASS shortcut"
        }
        if ($name -eq 'sumatra') {
            # An unsupported format must be left alone, even for an explicit shortcut.
            $stage = 'image protection and Ctrl+V'
            Click-SelectionControl '关闭浮条'
            Start-Sleep -Milliseconds 550
            $bitmap = [Drawing.Bitmap]::new(10,10)
            try { [Windows.Forms.Clipboard]::SetImage($bitmap) } finally { $bitmap.Dispose() }
            $sequence = [PreviewWindow]::GetClipboardSequenceNumber()
            if (!(Test-ReaderFocus)) { throw 'Reader lost focus before image check' }
            [Windows.Forms.SendKeys]::SendWait('^%t')
            $handle = Wait-SelectionWindow
            $window = [AutomationElement]::FromHandle($handle)
            $null = Wait-FangcunControl '手动粘贴选区'
            Start-Sleep -Milliseconds 500
            if ($sequence -ne [PreviewWindow]::GetClipboardSequenceNumber()) { throw 'Image clipboard modified' }
            Get-ReaderCapture "$name-manual"
            [Windows.Forms.Clipboard]::SetText($sampleText)
            Click-SelectionControl '手动粘贴选区'
            Start-Sleep -Milliseconds 350
            if ([PreviewWindow]::GetForegroundWindow() -ne $handle) { throw 'Paste field not focused' }
            [Windows.Forms.SendKeys]::SendWait('^v')
            $null = Wait-FangcunControl '复制译文'
            Start-Sleep -Milliseconds 450
            Get-ReaderCapture "$name-pasted"
            Write-Host "READER $name PASS protected image and manual paste"
        }
    } catch {
        Write-Warning "READER $name FAILED at $stage ($mode) $($_.Exception.Message)"
        if ($readerHandle -ne [IntPtr]::Zero) {
            try { Get-ReaderCapture "$name-check" } catch { Write-Warning 'Reader not foreground' }
        }
        $failed.Add($name)
    } finally {
        if ($handle -ne [IntPtr]::Zero -and [PreviewWindow]::IsWindowVisible($handle)) {
            $window = [AutomationElement]::FromHandle($handle)
            if (!(Test-Path "$outputDir\$name-card.png")) { Save-FangcunWindow "$name-card" }
            try { Click-SelectionControl '关闭浮条' } catch { Write-Warning 'Close failed' }
        }
        if ($readerHandle -ne [IntPtr]::Zero) { $null = $reader.CloseMainWindow() }
        Start-Sleep -Milliseconds 600
    }
}

$failed = [Collections.Generic.List[string]]::new()
$chrome = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
$edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
$zip = "$env:RUNNER_TEMP\sumatra.zip"
curl.exe -fsSL --max-time 55 -o $zip 'https://www.sumatrapdfreader.org/dl/rel/3.6.1/SumatraPDF-3.6.1-64.zip'
if ($LASTEXITCODE -ne 0 -or (Get-FileHash $zip).Hash -ne '98b33a518d42986856d225064b0cd2d3643ecf78cbf84ab873d26cc51877a544') {
    throw 'Could not verify the portable SumatraPDF package'
}
Expand-Archive $zip "$env:RUNNER_TEMP\sumatra"
$sumatra = "$env:RUNNER_TEMP\sumatra\SumatraPDF-3.6.1-64.exe"

# Restart the test app between readers so the same sample never hits its in-memory cache.
foreach ($test in @(
    @('chrome', $chrome, $sampleHtml),
    @('edge', $edge, $sampleHtml),
    @('chrome-pdf', $chrome, $samplePdf),
    @('edge-pdf', $edge, $samplePdf),
    @('sumatra', $sumatra, $samplePdf)
)) {
    if ($test[0] -ne 'chrome') {
        $app.Kill()
        $app.WaitForExit()
        $app = Start-Process "$env:RUNNER_TEMP\Fangcun\fangcun.exe" -PassThru
        for ($i = 0; $i -lt 60; $i++) {
            Start-Sleep -Milliseconds 250
            $app.Refresh()
            if ($app.HasExited) { throw 'Fangcun exited on restart' }
            $mainHandle = $app.MainWindowHandle
            if ($mainHandle -ne [IntPtr]::Zero) { break }
        }
        if ($mainHandle -eq [IntPtr]::Zero) { throw 'Missing Fangcun window on restart' }
        $handle = $mainHandle
        $window = [AutomationElement]::FromHandle($handle)
        Start-Sleep -Milliseconds 900
    }
    Test-Reader @test
}
if ($failed.Count) { throw "Reader checks failed: $($failed -join ', ')" }
