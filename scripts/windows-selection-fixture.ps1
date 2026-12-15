param()
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'GitHub-hosted desktop only' }

# Separate process with native UI Automation providers. Only synthetic text is used.
Add-Type -AssemblyName PresentationFramework
$form = [Windows.Window]::new()
$form.Title = 'Fangcun selection fixture'
$form.Left = 40
$form.Top = 60
$form.Width = 600
$form.Height = 210
$form.FontSize = 20
$form.Topmost = $true
$stack = [Windows.Controls.StackPanel]::new()
$stack.Margin = [Windows.Thickness]::new(20)
$text = [Windows.Controls.TextBox]::new()
$text.Text = '方寸划词测试'
$text.Padding = [Windows.Thickness]::new(10)
[Windows.Automation.AutomationProperties]::SetName($text, 'Sample text')
$password = [Windows.Controls.PasswordBox]::new()
$password.Password = 'synthetic only'
$password.Padding = [Windows.Thickness]::new(10)
[Windows.Automation.AutomationProperties]::SetName($password, 'Password field')
$null = $stack.Children.Add($text)
$null = $stack.Children.Add($password)
$form.Content = $stack
$form.Add_ContentRendered({ $null = $form.Activate(); $null = $text.Focus() })
$null = $form.ShowDialog()
