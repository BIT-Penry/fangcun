using namespace System.Windows.Automation

# Dot-sourced after the empty library and initial toolbox screenshots.
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true' -or
    !$app -or $app.Path -ne "$env:RUNNER_TEMP\Fangcun\fangcun.exe") {
    throw 'Fresh Windows preview installation required'
}

function Get-FangcunEditor([string]$label) {
    # The visible label can precede the actual edit field with the same UIA name.
    $condition = [PropertyCondition]::new([AutomationElement]::NameProperty, $label)
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        foreach ($item in $window.FindAll([TreeScope]::Descendants, $condition)) {
            $value = $null
            if ($item.TryGetCurrentPattern([ValuePattern]::Pattern, [ref]$value) -and !$value.Current.IsReadOnly) {
                return $item
            }
        }
        Start-Sleep -Milliseconds 200
    }
    throw "Missing editable field: $label"
}

function Assert-FangcunText([string]$label, [string]$expected) {
    $field = Get-FangcunEditor $label
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        $actual = $field.GetCurrentPattern([ValuePattern]::Pattern).Current.Value
        if (($actual -replace "`r", '') -ceq $expected) { return }
        Start-Sleep -Milliseconds 100
    }
    throw "Unexpected field value: $label"
}

function Set-FangcunText([string]$label, [string]$text) {
    $field = Get-FangcunEditor $label
    $field.SetFocus()
    $field.GetCurrentPattern([ValuePattern]::Pattern).SetValue($text)
    Assert-FangcunText $label $text
}

function Cancel-FangcunPrompt([string]$caption, [string]$body, [string]$captureName) {
    # Use function-local window/handle variables for the existing PrintWindow helper.
    # Restrict automation to the expected app-owned native dialog, never just send Escape.
    $parent = $handle
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        Start-Sleep -Milliseconds 200
        $handle = [PreviewWindow]::GetForegroundWindow()
        if ($handle -eq [IntPtr]::Zero -or $handle -eq $parent) { continue }
        [uint32]$owner = 0
        $null = [PreviewWindow]::GetWindowThreadProcessId($handle, [ref]$owner)
        if ($owner -ne $app.Id) { continue }
        $window = [AutomationElement]::FromHandle($handle)
        if ($window.Current.Name -ne $caption) { continue }
        $cancel = $null
        $foundBody = $false
        foreach ($item in $window.FindAll([TreeScope]::Descendants, [Condition]::TrueCondition)) {
            $label = $item.Current.Name
            if ($label -like "*$body*") { $foundBody = $true }
            if ($item.Current.ControlType -eq [ControlType]::Button -and $label -in '取消', 'Cancel') {
                $cancel = $item
            }
        }
        if (!$cancel -or !$foundBody) { continue }
        Save-FangcunWindow $captureName
        $cancel.GetCurrentPattern([InvokePattern]::Pattern).Invoke()
        for ($wait = 0; $wait -lt 40; $wait++) {
            Start-Sleep -Milliseconds 150
            if (![PreviewWindow]::IsWindowVisible($handle) -and [PreviewWindow]::GetForegroundWindow() -eq $parent) {
                return
            }
        }
        throw "Cancel did not return focus to Fangcun: $captureName"
    }
    throw "Missing app-owned confirmation or cancel button: $captureName"
}

# Exercise the editing handoff with synthetic text. No external OCR or screenshot permission.
Invoke-FangcunControl '打开文字识别'
$editor = Get-FangcunEditor '校对文字'
$editor.SetFocus()
if ([PreviewWindow]::GetForegroundWindow() -ne $handle) { throw 'OCR editor did not receive focus' }
[Windows.Forms.Clipboard]::SetText("方寸`r`n校对")
[Windows.Forms.SendKeys]::SendWait('^v')
Assert-FangcunText '校对文字' "方寸`n校对"
Invoke-FangcunControl '合并断行'
$null = Wait-FangcunControl '恢复断行'
Assert-FangcunText '校对文字' '方寸校对'
Set-FangcunText '校对文字' '方寸校对完成'
Save-FangcunWindow '12-ocr-text'
if (!$app.CloseMainWindow()) { throw 'Could not request close with an unsaved OCR edit' }
Cancel-FangcunPrompt '保留正在编辑的内容？' '仍有内容尚未保存' '13-cancel-close'
Assert-FangcunText '校对文字' '方寸校对完成'
$beforeCopy = [PreviewWindow]::GetClipboardSequenceNumber()
Invoke-FangcunControl '复制文字'
$null = Wait-FangcunControl '已复制'
if ([PreviewWindow]::GetClipboardSequenceNumber() -eq $beforeCopy -or
    [Windows.Forms.Clipboard]::GetText() -cne '方寸校对完成') { throw 'Edited OCR text was not copied' }
Invoke-FangcunControl '返回工具箱'
$null = Wait-FangcunControl '搜索工具'
Write-Host 'Windows text review paste, merge, edit, native close cancellation and copy passed'

Invoke-FangcunControl '书签'
Invoke-FangcunControl '添加第一条书签'
# Enter the URL last and submit without moving focus to another input. No metadata request.
$sampleTitle = '方寸预览书签'
$sampleUrl = 'https://fangcun-preview.invalid/bookmark'
Set-FangcunText '标题' $sampleTitle
Set-FangcunText '网页地址' $sampleUrl
Invoke-FangcunControl '保存书签'
$null = Wait-FangcunControl "打开 $sampleTitle"
Save-FangcunWindow '14-bookmark-saved'
Invoke-FangcunControl "更多操作 $sampleTitle"
Invoke-FangcunControl '删除书签'
Cancel-FangcunPrompt '方寸' $sampleTitle '15-bookmark-cancel'
$null = Wait-FangcunControl "打开 $sampleTitle"

# Close normally and verify against the reopened database, not just a cached list.
if (!$app.CloseMainWindow() -or !$app.WaitForExit(15000)) { throw 'Preview did not exit cleanly' }
$app = Start-Process "$env:RUNNER_TEMP\Fangcun\fangcun.exe" -PassThru
for ($attempt = 0; $attempt -lt 60; $attempt++) {
    $app.Refresh()
    if ($app.HasExited) { throw 'Preview exited during relaunch' }
    $handle = $app.MainWindowHandle
    if ($handle -ne [IntPtr]::Zero) { break }
    Start-Sleep -Milliseconds 250
}
if ($handle -eq [IntPtr]::Zero) { throw 'No window after relaunch' }
$window = [AutomationElement]::FromHandle($handle)
Invoke-FangcunControl '书签'
Invoke-FangcunControl "编辑 $sampleTitle"
Assert-FangcunText '标题' $sampleTitle
Assert-FangcunText '网页地址' $sampleUrl
Save-FangcunWindow '16-bookmark-reopened'
Invoke-FangcunControl '取消'
Invoke-FangcunControl '工具箱'
$null = Wait-FangcunControl '搜索工具'
Write-Host 'Native bookmark save, cancel deletion, relaunch and persisted URL/title passed'
