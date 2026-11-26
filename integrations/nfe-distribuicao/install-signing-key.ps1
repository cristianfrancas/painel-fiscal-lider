param(
  [Parameter(Mandatory = $true)]
  [ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })]
  [string]$PfxPath
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = [System.Windows.Forms.Form]::new()
$form.Text = 'Certificado A1 da Líder — Ciência da Operação'
$form.Size = [System.Drawing.Size]::new(470, 185)
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$label = [System.Windows.Forms.Label]::new()
$label.Text = 'Digite a senha do certificado A1 para ativar a assinatura da Ciência:'
$label.SetBounds(16, 15, 420, 36)
$input = [System.Windows.Forms.TextBox]::new()
$input.SetBounds(16, 56, 420, 25)
$input.UseSystemPasswordChar = $true
$ok = [System.Windows.Forms.Button]::new()
$ok.Text = 'Continuar'
$ok.SetBounds(336, 96, 100, 28)
$ok.Add_Click({ $form.DialogResult = [System.Windows.Forms.DialogResult]::OK; $form.Close() })
$form.Controls.AddRange(@($label, $input, $ok))
$form.AcceptButton = $ok

function Put-WorkerSecret([string]$name, [string]$value) {
  $siteRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
  $wrangler = Join-Path $siteRoot 'node_modules\wrangler\bin\wrangler.js'
  $node = (Get-Command node -ErrorAction Stop).Source
  $start = [System.Diagnostics.ProcessStartInfo]::new()
  $start.FileName = $node
  $start.WorkingDirectory = $siteRoot
  $start.ArgumentList.Add($wrangler)
  $start.ArgumentList.Add('secret')
  $start.ArgumentList.Add('put')
  $start.ArgumentList.Add($name)
  $start.ArgumentList.Add('--config')
  $start.ArgumentList.Add('integrations/nfe-distribuicao/wrangler.jsonc')
  $start.UseShellExecute = $false
  $start.CreateNoWindow = $true
  $start.RedirectStandardInput = $true
  $start.RedirectStandardOutput = $true
  $start.RedirectStandardError = $true
  $process = [System.Diagnostics.Process]::Start($start)
  try {
    $process.StandardInput.WriteLine($value)
    $process.StandardInput.Close()
    $output = $process.StandardOutput.ReadToEnd()
    $failure = $process.StandardError.ReadToEnd()
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw "Cloudflare recusou a instalação de $name`: $failure" }
    Write-Host "$name enviado ao cofre da Cloudflare."
  } finally { $process.Dispose() }
}

$password = $null
$passwordText = $null
$certificates = $null
$privateKey = $null
$keyPem = $null
$certPem = $null
try {
  if ($form.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { throw 'Instalação cancelada.' }
  $password = ConvertTo-SecureString -String $input.Text -AsPlainText -Force
  $input.Clear()
  $passwordText = [System.Net.NetworkCredential]::new('', $password).Password
  $flags = [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::Exportable -bor [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet
  $certificates = [System.Security.Cryptography.X509Certificates.X509Certificate2Collection]::new()
  $certificates.Import((Resolve-Path -LiteralPath $PfxPath).Path, $passwordText, $flags)
  $passwordText = $null
  $password.Dispose()
  $password = $null
  $leaf = @($certificates | Where-Object HasPrivateKey)[0]
  if (-not $leaf) { throw 'O arquivo A1 não contém chave privada.' }
  if ($leaf.Subject -notmatch '21615084\d{6}') { throw 'O certificado não pertence à Líder.' }
  if ($leaf.NotAfter -le (Get-Date)) { throw 'O certificado A1 está vencido.' }
  $privateKey = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($leaf)
  if (-not $privateKey) { throw 'O certificado A1 não usa chave RSA.' }
  $keyPem = $privateKey.ExportPkcs8PrivateKeyPem()
  $certPem = $leaf.ExportCertificatePem()
  Put-WorkerSecret 'NFE_SIGNING_CERT' $certPem
  Put-WorkerSecret 'NFE_SIGNING_KEY' $keyPem
  Write-Host 'Assinatura da Ciência configurada. Nenhuma manifestação foi transmitida.'
} finally {
  $input.Clear()
  $form.Dispose()
  if ($privateKey) { $privateKey.Dispose() }
  if ($password) { $password.Dispose() }
  $passwordText = $null
  $keyPem = $null
  $certPem = $null
}
