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
    $actual = ''
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        $raw = $field.GetCurrentPattern([ValuePattern]::Pattern).Current.Value
        $actual = if ($null -eq $raw) { '' } else { $raw }
        if (($actual -replace "`r", '') -ceq $expected) { return }
        Start-Sleep -Milliseconds 100
    }
    throw "Unexpected field value: $label (actualLength=$($actual.Length), focused=$($field.Current.HasKeyboardFocus))"
}

function Focus-FangcunEditor([string]$label) {
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        if ($app.HasExited) { throw "Preview exited while focusing editor: $label" }
        [uint32]$winPid = 0
        $null = [PreviewWindow]::GetWindowThreadProcessId($handle, [ref]$winPid)
        if ($winPid -ne $app.Id -or [PreviewWindow]::GetForegroundWindow() -ne $handle) {
            throw "Preview window lost foreground before focusing: $label"
        }
        $editor = Get-FangcunEditor $label
        if ($editor.Current.HasKeyboardFocus) { return $editor }
        try { $editor.SetFocus() } catch {}
        Start-Sleep -Milliseconds 120
        if ($editor.Current.HasKeyboardFocus) { return $editor }
        # WebView2 may ignore UIA SetFocus right after route mount; click inside the verified editor box.
        if ($attempt -ge 2) {
            $rect = $editor.Current.BoundingRectangle
            if (!$editor.Current.IsOffscreen -and $rect.Width -gt 4 -and $rect.Height -gt 4) {
                $point = [Drawing.Point]::new([int]($rect.Left + $rect.Width / 2), [int]($rect.Top + $rect.Height / 2))
                if ($window.Current.BoundingRectangle.Contains($point.X, $point.Y) -and
                    [PreviewWindow]::GetForegroundWindow() -eq $handle) {
                    [Windows.Forms.Cursor]::Position = $point
                    Start-Sleep -Milliseconds 60
                    [PreviewWindow]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
                    try {
                        Start-Sleep -Milliseconds 80
                    } finally {
                        [PreviewWindow]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
                    }
                    [Windows.Forms.Cursor]::Position = [Drawing.Point]::new(2, 2)
                    Start-Sleep -Milliseconds 120
                    if ($editor.Current.HasKeyboardFocus) { return $editor }
                }
            }
        }
        Start-Sleep -Milliseconds 100
    }
    throw "Editor did not acquire keyboard focus: $label"
}

function Set-FangcunText([string]$label, [string]$text) {
    $field = Get-FangcunEditor $label
    $field.SetFocus()
    $field.GetCurrentPattern([ValuePattern]::Pattern).SetValue($text)
    Assert-FangcunText $label $text
}

# Both the native close prompt and the rfd bookmark dialog use TaskDialogIndirect.
# The window title and content are separate. The UIA root name can include both.
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class FangcunTaskDialog {
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint command);
    [DllImport("user32.dll")] public static extern IntPtr GetLastActivePopup(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int length);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr button, IntPtr unused);
    [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr dialog, int id);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr hwnd);
    [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetClassName(IntPtr hwnd, StringBuilder text, int length);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent, IntPtr hwnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr FindWindowEx(IntPtr parent, IntPtr childAfter, string className, string windowName);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint message, UIntPtr size,
                                          StringBuilder text, uint flags, uint timeout, out UIntPtr result);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint message, IntPtr wParam,
                                          string text, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint message, IntPtr wParam,
                                          IntPtr lParam, uint flags, uint timeout, out IntPtr result);
    public static string NativeCancelLabel(IntPtr dialog) {
        // The safe choice is ID 1001. WM_GETTEXT can read a child of the verified preview
        // process, whereas GetWindowText only retrieves the dialog caption.
        IntPtr button = GetDlgItem(dialog, 1001);
        if (button == IntPtr.Zero || !IsWindowEnabled(button) || !IsWindowVisible(button)) return "";
        return ButtonLabel(button);
    }
    static string ButtonLabel(IntPtr button) {
        var text = new StringBuilder(80);
        UIntPtr result;
        if (SendMessageTimeout(button, 13, new UIntPtr((uint)text.Capacity), text, 2, 250, out result) == IntPtr.Zero)
            return "";
        return text.ToString();
    }
    // File dialogs can expose the primary action as a split button. Use the actual
    // dialog item, not a descendant whose UIA AutomationId happens to match.
    public static IntPtr FileButton(IntPtr dialog, int id) {
        if (id != 1 && id != 2) return IntPtr.Zero;
        IntPtr button = GetDlgItem(dialog, id);
        var cls = new StringBuilder(40);
        if (button == IntPtr.Zero || GetDlgCtrlID(button) != id || GetParent(button) != dialog ||
            !IsWindowVisible(button) || !IsWindowEnabled(button) ||
            GetClassName(button, cls, cls.Capacity) == 0 || cls.ToString() != "Button") return IntPtr.Zero;
        string label = ButtonLabel(button).Replace("&", "").Trim();
        bool match = id == 1 ? label == "Open" || label == "打开" || label == "打开(O)"
                             : label == "Cancel" || label == "取消" || label == "取消(C)";
        return match ? button : IntPtr.Zero;
    }
    public static bool ClickFileButton(IntPtr dialog, int id, IntPtr button) {
        return button != IntPtr.Zero && FileButton(dialog, id) == button &&
            PostMessage(button, 0x00F5 /* BM_CLICK */, IntPtr.Zero, IntPtr.Zero);
    }
    // Only structural diagnostics, never log file names or dialog contents.
    public static string FileButtonState(IntPtr dialog, int id) {
        IntPtr button = GetDlgItem(dialog, id);
        if (button == IntPtr.Zero) return "absent";
        var cls = new StringBuilder(40);
        GetClassName(button, cls, cls.Capacity);
        return String.Format("direct={0}, class={1}, visible={2}, enabled={3}, labelLength={4}",
            GetParent(button) == dialog, cls, IsWindowVisible(button), IsWindowEnabled(button),
            ButtonLabel(button).Length);
    }
    static string WindowClass(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero) return "";
        var cls = new StringBuilder(64);
        return GetClassName(hwnd, cls, cls.Capacity) > 0 ? cls.ToString() : "";
    }
    static bool SameProcess(IntPtr hwnd, uint expectedPid) {
        if (hwnd == IntPtr.Zero) return false;
        uint pid = 0;
        return GetWindowThreadProcessId(hwnd, out pid) != 0 && pid == expectedPid;
    }
    static IntPtr FindUniqueChild(IntPtr parent, string className) {
        if (parent == IntPtr.Zero) return IntPtr.Zero;
        IntPtr first = FindWindowEx(parent, IntPtr.Zero, className, null);
        if (first == IntPtr.Zero) return IntPtr.Zero;
        if (FindWindowEx(parent, first, className, null) != IntPtr.Zero) return IntPtr.Zero;
        return first;
    }
    static bool HasFileNameHostAncestor(IntPtr dialog, IntPtr edit, uint expectedPid) {
        IntPtr current = edit;
        bool sawHost = false;
        for (int depth = 0; depth < 16; depth++) {
            if (current == IntPtr.Zero || !SameProcess(current, expectedPid)) return false;
            string cls = WindowClass(current);
            int id = GetDlgCtrlID(current);
            if (id == 1148 && (cls == "ComboBoxEx32" || cls == "ComboBox" || (current == edit && cls == "Edit"))) {
                sawHost = true;
            }
            IntPtr parent = GetParent(current);
            if (parent == dialog) return sawHost;
            current = parent;
        }
        return false;
    }
    public static bool VerifyFileNameEdit(IntPtr dialog, IntPtr edit, uint expectedPid) {
        if (dialog == IntPtr.Zero || edit == IntPtr.Zero) return false;
        if (!SameProcess(dialog, expectedPid) || !SameProcess(edit, expectedPid)) return false;
        if (WindowClass(dialog) != "#32770" || !IsChild(dialog, edit)) return false;
        if (WindowClass(edit) != "Edit" || !IsWindowVisible(edit) || !IsWindowEnabled(edit)) return false;
        int style = GetWindowLong(edit, -16 /* GWL_STYLE */);
        if ((style & 0x0800 /* ES_READONLY */) != 0) return false;
        return HasFileNameHostAncestor(dialog, edit, expectedPid);
    }
    public static IntPtr FileNameEdit(IntPtr dialog, uint expectedPid) {
        if (dialog == IntPtr.Zero || !SameProcess(dialog, expectedPid) || WindowClass(dialog) != "#32770")
            return IntPtr.Zero;
        IntPtr host = GetDlgItem(dialog, 1148);
        if (host == IntPtr.Zero || GetDlgCtrlID(host) != 1148 || GetParent(host) != dialog ||
            !SameProcess(host, expectedPid)) {
            return IntPtr.Zero;
        }
        string hostClass = WindowClass(host);
        IntPtr edit = IntPtr.Zero;
        if (hostClass == "ComboBoxEx32") {
            IntPtr combo = FindUniqueChild(host, "ComboBox");
            IntPtr editFromTree = combo != IntPtr.Zero ? FindUniqueChild(combo, "Edit") : IntPtr.Zero;
            IntPtr editFromMsg = IntPtr.Zero;
            IntPtr msgRes;
            if (SendMessageTimeout(host, 0x0407 /* CBEM_GETEDITCONTROL */, IntPtr.Zero, IntPtr.Zero,
                                   2 /* SMTO_ABORTIFHUNG */, 250, out msgRes) != IntPtr.Zero) {
                editFromMsg = msgRes;
            }
            if (editFromTree != IntPtr.Zero && editFromMsg != IntPtr.Zero && editFromTree != editFromMsg) {
                return IntPtr.Zero;
            }
            edit = editFromTree != IntPtr.Zero ? editFromTree : editFromMsg;
        } else if (hostClass == "ComboBox") {
            edit = FindUniqueChild(host, "Edit");
        } else if (hostClass == "Edit") {
            edit = host;
        }
        return VerifyFileNameEdit(dialog, edit, expectedPid) ? edit : IntPtr.Zero;
    }
    // Only structural diagnostics, never log file names or dialog contents.
    public static string FileNameEditState(IntPtr dialog, IntPtr edit, uint expectedPid) {
        if (edit == IntPtr.Zero) return "absent";
        int style = GetWindowLong(edit, -16 /* GWL_STYLE */);
        return String.Format("samePid={0}, child={1}, class={2}, visible={3}, enabled={4}, readonly={5}, host1148={6}",
            SameProcess(edit, expectedPid), IsChild(dialog, edit), WindowClass(edit),
            IsWindowVisible(edit), IsWindowEnabled(edit), (style & 0x0800 /* ES_READONLY */) != 0,
            HasFileNameHostAncestor(dialog, edit, expectedPid));
    }
    public static string ReadFileNameEditText(IntPtr dialog, IntPtr edit, uint expectedPid) {
        if (!VerifyFileNameEdit(dialog, edit, expectedPid)) return "";
        IntPtr lenRes;
        if (SendMessageTimeout(edit, 0x000E /* WM_GETTEXTLENGTH */, IntPtr.Zero, IntPtr.Zero,
                               2 /* SMTO_ABORTIFHUNG */, 250, out lenRes) == IntPtr.Zero) {
            return "";
        }
        long rawLen = lenRes.ToInt64();
        if (rawLen <= 0 || rawLen > 32768) return "";
        var text = new StringBuilder((int)rawLen + 2);
        UIntPtr copied;
        if (SendMessageTimeout(edit, 0x000D /* WM_GETTEXT */, new UIntPtr((uint)text.Capacity), text,
                               2 /* SMTO_ABORTIFHUNG */, 500, out copied) == IntPtr.Zero) {
            return "";
        }
        return text.ToString();
    }
    public static bool SetFileNameEditText(IntPtr dialog, IntPtr edit, uint expectedPid, string text) {
        if (String.IsNullOrEmpty(text) || text.Length > 32768 || !VerifyFileNameEdit(dialog, edit, expectedPid))
            return false;
        IntPtr res;
        // Move dialog keyboard focus to the verified edit control without AttachThreadInput.
        SendMessageTimeout(dialog, 0x0028 /* WM_NEXTDLGCTL */, edit, new IntPtr(1),
                           2 /* SMTO_ABORTIFHUNG */, 250, out res);
        if (SendMessageTimeout(edit, 0x000C /* WM_SETTEXT */, IntPtr.Zero, text,
                               2 /* SMTO_ABORTIFHUNG */, 500, out res) == IntPtr.Zero ||
            res == IntPtr.Zero) {
            return false;
        }
        // Single-line Edit emits EN_CHANGE on WM_SETTEXT, and ComboBox forwards CBN_EDITCHANGE.
        // Mark the edit modified and place the caret at the end, then verify via WM_GETTEXT.
        SendMessageTimeout(edit, 0x00B9 /* EM_SETMODIFY */, new IntPtr(1), IntPtr.Zero,
                           2 /* SMTO_ABORTIFHUNG */, 250, out res);
        IntPtr endPos = new IntPtr(text.Length);
        SendMessageTimeout(edit, 0x00B1 /* EM_SETSEL */, endPos, endPos,
                           2 /* SMTO_ABORTIFHUNG */, 250, out res);
        return ReadFileNameEditText(dialog, edit, expectedPid) == text;
    }
    public static bool HasOwner(IntPtr hwnd, IntPtr parent) {
        return GetWindow(hwnd, 4 /* GW_OWNER */) == parent;
    }
    public static string Caption(IntPtr hwnd) {
        var text = new StringBuilder(256);
        GetWindowText(hwnd, text, text.Capacity);
        return text.ToString();
    }
    public static bool ClickCustomCancel(IntPtr hwnd) {
        // TDM_CLICK_BUTTON, ID_CUSTOM_CANCEL. ID 1008 is "discard", never invoke it.
        return PostMessage(hwnd, 0x0400 + 102, new IntPtr(1001), IntPtr.Zero);
    }
}
'@

function Test-FangcunPromptOwner([IntPtr]$candidate, [IntPtr]$parent) {
    if ($candidate -eq [IntPtr]::Zero -or $candidate -eq $parent -or
        ![PreviewWindow]::IsWindowVisible($candidate)) { return $false }
    [uint32]$owner = 0
    $null = [PreviewWindow]::GetWindowThreadProcessId($candidate, [ref]$owner)
    return $owner -eq $app.Id -and [FangcunTaskDialog]::HasOwner($candidate, $parent)
}

function Wait-FangcunAbsent([string]$name) {
    $condition = [PropertyCondition]::new([AutomationElement]::NameProperty, $name)
    for ($attempt = 0; $attempt -lt 50; $attempt++) {
        if ($app.HasExited) { throw "Preview exited while waiting for dismissal: $name" }
        if (!$window.FindFirst([TreeScope]::Descendants, $condition)) { return }
        Start-Sleep -Milliseconds 150
    }
    throw "Control still present: $name"
}

function Test-FangcunBookmarkPicker([IntPtr]$picker) {
    return [PreviewWindow]::GetForegroundWindow() -eq $picker -and
        (Test-FangcunPromptOwner $picker $handle) -and
        [FangcunTaskDialog]::Caption($picker) -ceq '导入浏览器书签'
}

function Get-FangcunFileButton([IntPtr]$picker, [int]$id) {
    $button = [FangcunTaskDialog]::FileButton($picker, $id)
    if ($button -eq [IntPtr]::Zero) { return $button }
    [uint32]$buttonProcess = 0
    $null = [PreviewWindow]::GetWindowThreadProcessId($button, [ref]$buttonProcess)
    if ($buttonProcess -ne $app.Id) { throw 'Unexpected system picker button process' }
    return $button
}

function Open-FangcunBookmarkFile([string]$path) {
    Invoke-FangcunControl '导入 HTML'
    $last = 'No foreground picker owned by the preview'
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        Start-Sleep -Milliseconds 200
        if ($app.HasExited) { throw 'Preview exited while opening the bookmark picker' }
        $picker = [PreviewWindow]::GetForegroundWindow()
        if (!(Test-FangcunBookmarkPicker $picker)) { continue }
        $dialog = [AutomationElement]::FromHandle($picker)
        if ($dialog.Current.ProcessId -ne $app.Id -or $dialog.Current.ClassName -cne '#32770') {
            throw 'Unexpected bookmark picker process or window class'
        }
        # The common dialog may expose Value on the editable combo itself, on
        # its inner edit, or on both. Never target a generic Explorer search box.
        # On Windows Server 2025, managed UIA2 can expose ComboBoxEx32/ComboBox/Edit
        # as Pane (50033) with writable=False; fall back to a strictly verified Win32 Edit HWND.
        $value = $null
        $editHwnd = [IntPtr]::Zero
        $uiaEditHwnds = @()
        $id = [AutomationElement]::AutomationIdProperty
        $hostElement = $dialog.FindFirst([TreeScope]::Descendants, [PropertyCondition]::new($id, 'FileNameControlHost'))
        if (!$hostElement) {
            $hostElement = $dialog.FindFirst([TreeScope]::Descendants, [PropertyCondition]::new($id, '1148'))
        }
        $last = "File name host=$([bool]$hostElement), open=$([FangcunTaskDialog]::FileButtonState($picker, 1))"
        if ($hostElement) {
            if ($hostElement.Current.ProcessId -ne $app.Id) { throw 'Unexpected file name host process' }
            $controls = $hostElement.FindAll([TreeScope]::Subtree, [System.Windows.Automation.Condition]::TrueCondition)
            $edits = @()
            $combos = @()
            foreach ($control in $controls) {
                $info = $control.Current
                $pattern = $null
                $writable = $control.TryGetCurrentPattern([ValuePattern]::Pattern, [ref]$pattern) -and !$pattern.Current.IsReadOnly
                $last += ", type=$($info.ControlType.Id)/$($info.ClassName)/writable=$writable"
                if ($info.ProcessId -eq $app.Id -and $info.ClassName -ceq 'Edit' -and $info.NativeWindowHandle -ne 0) {
                    $uiaEditHwnds += [IntPtr]$info.NativeWindowHandle
                }
                if (!$writable -or !$info.IsEnabled -or $info.IsOffscreen -or $info.ProcessId -ne $app.Id) { continue }
                if ($info.ControlType.Id -eq [ControlType]::Edit.Id -or $info.ClassName -ceq 'Edit') {
                    $edits += $pattern
                } elseif ($info.ControlType.Id -eq [ControlType]::ComboBox.Id -or
                    $info.AutomationId -cin '1148', 'FileNameControlHost') {
                    $combos += $pattern
                }
            }
            $last += ", writable file name edits=$($edits.Count), combo boxes=$($combos.Count)"
            if ($edits.Count -eq 1) { $value = $edits[0] }
            elseif ($edits.Count -eq 0 -and $combos.Count -eq 1) { $value = $combos[0] }
        }
        if (!$value) {
            $win32Edit = [FangcunTaskDialog]::FileNameEdit($picker, [uint32]$app.Id)
            if ($win32Edit -ne [IntPtr]::Zero) {
                if ($uiaEditHwnds.Count -eq 1 -and $uiaEditHwnds[0] -ne $win32Edit) {
                    $last += ', win32EditMismatch=True'
                    continue
                }
                $editHwnd = $win32Edit
            } elseif ($uiaEditHwnds.Count -eq 1) {
                if ([FangcunTaskDialog]::VerifyFileNameEdit($picker, $uiaEditHwnds[0], [uint32]$app.Id)) {
                    $editHwnd = $uiaEditHwnds[0]
                } else {
                    $last += ", uiaEditWin32=$([FangcunTaskDialog]::FileNameEditState($picker, $uiaEditHwnds[0], [uint32]$app.Id))"
                }
            }
            $last += ", win32Edit=$([FangcunTaskDialog]::FileNameEditState($picker, $editHwnd, [uint32]$app.Id))"
            if ($editHwnd -eq [IntPtr]::Zero) { continue }
        }
        $openButton = Get-FangcunFileButton $picker 1
        $last += ", open button=$([FangcunTaskDialog]::FileButtonState($picker, 1))"
        if ($openButton -eq [IntPtr]::Zero) { continue }
        if (!(Test-FangcunBookmarkPicker $picker)) { throw 'Bookmark picker changed before input' }
        if ($value) {
            $value.SetValue($path)
            $actualPath = $value.Current.Value
        } else {
            if (![FangcunTaskDialog]::SetFileNameEditText($picker, $editHwnd, [uint32]$app.Id, $path)) {
                throw "Failed to set bookmark path via verified Win32 edit ($([FangcunTaskDialog]::FileNameEditState($picker, $editHwnd, [uint32]$app.Id)))"
            }
            $actualPath = [FangcunTaskDialog]::ReadFileNameEditText($picker, $editHwnd, [uint32]$app.Id)
            Write-Host 'Bookmark picker path verified via Win32 Edit HWND fallback'
        }
        $openButton = Get-FangcunFileButton $picker 1
        if ($actualPath -cne $path -or $openButton -eq [IntPtr]::Zero -or
            !(Test-FangcunBookmarkPicker $picker) -or
            ![FangcunTaskDialog]::ClickFileButton($picker, 1, $openButton)) {
            throw 'Bookmark path or picker changed before opening'
        }
        for ($wait = 0; $wait -lt 50; $wait++) {
            Start-Sleep -Milliseconds 150
            if (![PreviewWindow]::IsWindowVisible($picker) -and [PreviewWindow]::GetForegroundWindow() -eq $handle) {
                return
            }
        }
        throw 'Bookmark picker did not return focus to Fangcun'
    }
    throw "Missing verified bookmark picker controls ($last)"
}

function Test-FangcunImportPreview([int]$count) {
    $null = Wait-FangcunControl '这里还没有书签'
    $path = Join-Path $env:RUNNER_TEMP ("fangcun-{0}-{1}.html" -f $count, [Guid]::NewGuid())
    # Reuse the first N URLs across cases so any unexpected earlier import is detectable.
    $rows = foreach ($i in 1..$count) {
        '<DT><A HREF="https://fangcun-preview.invalid/local/{0}">预览 {0}</A></DT>' -f $i
    }
    $html = '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL>' + ($rows -join "`n") + '</DL>'
    [IO.File]::WriteAllText($path, $html, [Text.UTF8Encoding]::new($false))
    try {
        Write-Host "Opening $count local bookmark(s) on the empty hosted preview"
        Open-FangcunBookmarkFile $path
        $null = Wait-FangcunControl '导入检查'
        $null = Wait-FangcunControl "本次 $count 条书签仅在本机导入，联网默认关闭。"
        $null = Wait-FangcunControl '未发现资料库中的重复网址'
        $null = Wait-FangcunControl "导入 $count 条书签"
        Save-FangcunWindow "18-local-preview-$count"
        # WebView2 may expose the heading and its dialog with the same name.
        $title = [PropertyCondition]::new([AutomationElement]::NameProperty, '导入检查')
        $cancelName = [PropertyCondition]::new([AutomationElement]::NameProperty, '取消')
        $dialogs = @($window.FindAll([TreeScope]::Descendants, $title) | Where-Object {
            $_.FindFirst([TreeScope]::Descendants, $cancelName)
        })
        if ($dialogs.Count -ne 1) { throw "Missing unique import dialog for $count bookmarks" }
        $checkType = [PropertyCondition]::new([AutomationElement]::ControlTypeProperty, [ControlType]::CheckBox)
        $options = $dialogs[0].FindAll([TreeScope]::Descendants, $checkType)
        if ($options.Count -ne 1 -or $options[0].Current.Name -cnotlike '联网补全网页资料*' -or
            $options[0].GetCurrentPattern([TogglePattern]::Pattern).Current.ToggleState -ne [ToggleState]::Off) {
            throw "Expected one unchecked network option and no AI option for $count bookmarks"
        }
        $cancel = @($dialogs[0].FindAll([TreeScope]::Descendants, $cancelName) | Where-Object {
            $_.Current.ControlType.Id -eq [ControlType]::Button.Id -and $_.Current.IsEnabled
        })
        if ($cancel.Count -ne 1 -or [PreviewWindow]::GetForegroundWindow() -ne $handle) {
            throw "Unverified preview cancellation for $count bookmarks"
        }
        $cancel[0].GetCurrentPattern([InvokePattern]::Pattern).Invoke()
        Wait-FangcunAbsent '导入检查'
        $null = Wait-FangcunControl '这里还没有书签'
        $null = Wait-FangcunControl '添加第一条书签'
        Save-FangcunWindow "19-cancel-preview-$count"
        Write-Host "Local preview of $count bookmarks cancelled with the library still empty"
    } finally {
        [IO.File]::Delete($path)
    }
}

function Select-FangcunProvider([string]$name) {
    $condition = [PropertyCondition]::new([AutomationElement]::NameProperty, $name)
    $radios = @($window.FindAll([TreeScope]::Descendants, $condition) | Where-Object {
        $_.Current.ControlType.Id -eq [ControlType]::RadioButton.Id -and $_.Current.IsEnabled
    })
    if ($radios.Count -ne 1 -or [PreviewWindow]::GetForegroundWindow() -ne $handle) {
        throw "Missing unique provider radio button: $name"
    }
    $pattern = $null
    if ($radios[0].TryGetCurrentPattern([SelectionItemPattern]::Pattern, [ref]$pattern)) {
        $pattern.Select()
    } else {
        $radios[0].GetCurrentPattern([InvokePattern]::Pattern).Invoke()
    }
    $null = Wait-FangcunControl "$name 连接配置"
}

function Test-FangcunHttpGuidance {
    # Verify only the form state. Never type a credential, request models or save a profile.
    $warning = '远程服务须改用 HTTPS，修改地址后请重新输入密钥。'
    $local = '仅 localhost 和本机回环地址可用 HTTP。'
    $null = Wait-FangcunControl 'DeepSeek 连接配置'
    Select-FangcunProvider '自定义'
    Assert-FangcunText 'Base URL' ''
    Set-FangcunText 'Base URL' 'http://fangcun-preview.invalid/v1'
    $null = Wait-FangcunControl $warning
    Wait-FangcunAbsent $local
    Save-FangcunWindow '20-http-remote-warning'
    Set-FangcunText 'Base URL' 'http://127.0.0.1:11434/v1'
    $null = Wait-FangcunControl $local
    Wait-FangcunAbsent $warning
    Save-FangcunWindow '21-http-loopback-guidance'
    Set-FangcunText 'Base URL' ''
    Select-FangcunProvider 'DeepSeek'
    Wait-FangcunAbsent 'Base URL'
    Write-Host 'Remote HTTP warning and loopback guidance passed without a key, request or saved service'
}

function Cancel-FangcunPrompt([string]$caption, [string]$body, [string]$captureName) {
    # Use function-local window/handle variables for the existing PrintWindow helper.
    # Restrict automation to the expected app-owned native dialog, never just send Escape.
    $parent = $handle
    $expected = if ($captureName -ceq '13-cancel-close') { '继续编辑' } else { '取消' }
    $last = 'No visible owned popup'
    $diagnosticSaved = $false
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        Start-Sleep -Milliseconds 200
        if ($app.HasExited) { throw "Fangcun exited instead of asking: $captureName" }
        $handle = [PreviewWindow]::GetForegroundWindow()
        if (!(Test-FangcunPromptOwner $handle $parent)) {
            $handle = [FangcunTaskDialog]::GetLastActivePopup($parent)
            if (!(Test-FangcunPromptOwner $handle $parent)) { continue }
        }
        $title = [FangcunTaskDialog]::Caption($handle) -replace '\p{Cf}', ''
        $window = [AutomationElement]::FromHandle($handle)
        if (!$window -or $window.Current.ProcessId -ne $app.Id) { $last = 'UIA process mismatch'; continue }
        $labels = [Text.StringBuilder]::new()
        $controls = @()
        $matchesCancel = @()
        $items = @($window) + @($window.FindAll([TreeScope]::Descendants, [Condition]::TrueCondition))
        foreach ($item in $items) {
            $info = $item.Current
            $controls += "$($info.ProcessId):$($info.ControlType.Id):$($info.AutomationId)=$($info.Name):$($info.IsEnabled)"
            if ($info.ProcessId -ne $app.Id) { continue }
            $null = $labels.Append($info.Name)
            $null = $labels.Append($info.HelpText)
            # Windows Server's TaskDialog exposes custom commands as UIA panes.
            # Only the safe command can qualify, even if another pane has the same label.
            $cancelPane = $info.ControlType.Id -eq [System.Windows.Automation.ControlType]::Pane.Id -and
                $info.AutomationId -ceq 'CommandButton_1001'
            if ($cancelPane -or $info.ControlType.Id -eq [System.Windows.Automation.ControlType]::Button.Id) {
                $label = $info.Name -replace '[\s\p{Cf}&]', '' -replace '\([A-Za-z]\)$', ''
                if ($info.IsEnabled -and $label -ceq $expected -and
                    $info.AutomationId -cnotmatch '^(CommandButton_)?(1000|1004|1008)$') {
                    $matchesCancel += $item
                }
            } else {
                $textPattern = $null
                if ($item.TryGetCurrentPattern([TextPattern]::Pattern, [ref]$textPattern)) {
                    $null = $labels.Append($textPattern.DocumentRange.GetText(512))
                }
            }
        }
        $foundBody = ($labels.ToString() -replace '[\s\p{Cf}]', '').Contains($body)
        $foreground = [PreviewWindow]::GetForegroundWindow() -eq $handle
        $nativeLabel = [FangcunTaskDialog]::NativeCancelLabel($handle) -replace '[\s\p{Cf}&]', '' -replace '\([A-Za-z]\)$', ''
        $nativeCancel = $nativeLabel -ceq $expected
        $last = "native=[$title] UIA=[$($window.Current.Name)] class=$($window.Current.ClassName) foreground=$foreground body=$foundBody cancel=[$nativeLabel] controls=[$($controls -join ', ')]"
        if ($title -cne $caption -or !$foundBody -or !$foreground -or $window.Current.ClassName -ne '#32770' -or
            $matchesCancel.Count -gt 1 -or ($matchesCancel.Count -eq 0 -and !$nativeCancel)) {
            if (!$diagnosticSaved -and $attempt -ge 4) {
                Write-Host "Waiting for $captureName $last"
                Save-FangcunWindow "$captureName-unmatched"
                $diagnosticSaved = $true
            }
            continue
        }
        Save-FangcunWindow $captureName
        if (!(Test-FangcunPromptOwner $handle $parent) -or [PreviewWindow]::GetForegroundWindow() -ne $handle -or
            ([FangcunTaskDialog]::Caption($handle) -replace '\p{Cf}', '') -cne $caption) {
            throw "Confirmation changed before cancellation: $captureName"
        }
        Write-Host "Confirmed $captureName $last"
        $invoke = $null
        if ($matchesCancel.Count -eq 1 -and $matchesCancel[0].TryGetCurrentPattern([InvokePattern]::Pattern, [ref]$invoke)) {
            $invoke.Invoke()
        } elseif ((!$nativeCancel -and $matchesCancel[0].Current.AutomationId -cnotin '1001', 'CommandButton_1001') -or
            ![FangcunTaskDialog]::ClickCustomCancel($handle)) {
            throw "Cannot activate verified cancel button: $captureName"
        }
        for ($wait = 0; $wait -lt 40; $wait++) {
            Start-Sleep -Milliseconds 150
            if (![PreviewWindow]::IsWindowVisible($handle) -and [PreviewWindow]::GetForegroundWindow() -eq $parent) {
                return
            }
        }
        throw "Cancel did not return focus to Fangcun: $captureName"
    }
    throw "Missing app-owned confirmation or cancel button: $captureName ($last)"
}

# Exercise the editing handoff with synthetic text. No external OCR or screenshot permission.
Invoke-FangcunControl '打开文字识别'
$editor = Focus-FangcunEditor '校对文字'
[Windows.Forms.Clipboard]::SetText("方寸`r`n校对")
if ([Windows.Forms.Clipboard]::GetText() -cne "方寸`r`n校对") { throw 'Synthetic OCR clipboard text was not set' }
if ([PreviewWindow]::GetForegroundWindow() -ne $handle -or !$editor.Current.HasKeyboardFocus) {
    $editor = Focus-FangcunEditor '校对文字'
}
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
foreach ($size in 1, 30, 31) { Test-FangcunImportPreview $size }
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

# Exercise the native picker without handing an image to another process.
Invoke-FangcunControl '打开文字识别'
Set-FangcunText '校对文字' '保留校对稿'
$clipboardBeforePicker = [PreviewWindow]::GetClipboardSequenceNumber()
Invoke-FangcunControl '选择图片识别'
$picker = [IntPtr]::Zero
for ($attempt = 0; $attempt -lt 60; $attempt++) {
    Start-Sleep -Milliseconds 200
    $candidate = [PreviewWindow]::GetForegroundWindow()
    if ((Test-FangcunPromptOwner $candidate $handle) -and
        [FangcunTaskDialog]::Caption($candidate) -ceq '选择本机图片，用 PowerToys 识别文字') {
        $picker = $candidate
        break
    }
}
if ($picker -eq [IntPtr]::Zero) { throw 'Missing app-owned PowerToys image picker' }
$cancelButton = [IntPtr]::Zero
# The caption can become visible before the system has populated the file dialog.
# ID 2 may also exist in a nested shell view. Require exactly one usable button.
for ($attempt = 0; $attempt -lt 60; $attempt++) {
    if ($app.HasExited) { throw 'App closed during image selection' }
    if (!(Test-FangcunPromptOwner $picker $handle) -or
        [PreviewWindow]::GetForegroundWindow() -ne $picker -or
        [FangcunTaskDialog]::Caption($picker) -cne '选择本机图片，用 PowerToys 识别文字') {
        throw 'Image picker lost ownership or focus'
    }
    $dialog = [AutomationElement]::FromHandle($picker)
    if ($dialog.Current.ProcessId -ne $app.Id -or $dialog.Current.ClassName -cne '#32770') {
        throw 'Unexpected image picker process or class'
    }
    $cancelButton = Get-FangcunFileButton $picker 2
    if ($cancelButton -ne [IntPtr]::Zero) { break }
    Start-Sleep -Milliseconds 150
}
if ($cancelButton -eq [IntPtr]::Zero -or !(Test-FangcunPromptOwner $picker $handle) -or
    [PreviewWindow]::GetForegroundWindow() -ne $picker -or
    [FangcunTaskDialog]::Caption($picker) -cne '选择本机图片，用 PowerToys 识别文字' -or
    ![FangcunTaskDialog]::ClickFileButton($picker, 2, $cancelButton)) {
    throw "No verified file picker cancel button ($([FangcunTaskDialog]::FileButtonState($picker, 2)))"
}
for ($attempt = 0; $attempt -lt 50; $attempt++) {
    if (![PreviewWindow]::IsWindowVisible($picker) -and [PreviewWindow]::GetForegroundWindow() -eq $handle) { break }
    Start-Sleep -Milliseconds 150
}
if ([PreviewWindow]::IsWindowVisible($picker) -or [PreviewWindow]::GetForegroundWindow() -ne $handle -or
    [PreviewWindow]::GetClipboardSequenceNumber() -ne $clipboardBeforePicker) { throw 'File picker cancellation failed' }
$restored = Wait-FangcunControl '选择图片识别'
if (!$restored.Current.IsEnabled) { throw 'OCR picker did not become available after cancellation' }
Assert-FangcunText '校对文字' '保留校对稿'
Save-FangcunWindow '17-ocr-picker-cancel'
Invoke-FangcunControl '复制文字'
$null = Wait-FangcunControl '已复制'
Invoke-FangcunControl '返回工具箱'
$null = Wait-FangcunControl '搜索工具'
Write-Host 'Image picker cancellation preserved draft and clipboard. No OCR engine was run.'
