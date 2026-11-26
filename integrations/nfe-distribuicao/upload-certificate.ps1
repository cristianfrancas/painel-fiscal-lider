param(
  [Parameter(Mandatory = $true)]
  [ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })]
  [string]$PfxPath,
  [switch]$Gui
)

$ErrorActionPreference = 'Stop'
$certPath = $null
$keyPath = $null
$tempDir = $null
$password = $null
$passwordText = $null
$certificates = $null
$privateKey = $null

function Read-LocalCertificatePassword {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $form = [System.Windows.Forms.Form]::new()
  $form.Text = 'Certificado A1 da Lider'
  $form.Size = [System.Drawing.Size]::new(430, 175)
  $form.StartPosition = 'CenterScreen'
  $form.TopMost = $true
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $label = [System.Windows.Forms.Label]::new()
  $label.Text = 'Digite a senha do arquivo A1 para enviar o certificado a Cloudflare:'
  $label.SetBounds(16, 15, 390, 36)
  $input = [System.Windows.Forms.TextBox]::new()
  $input.SetBounds(16, 53, 390, 25)
  $input.UseSystemPasswordChar = $true
  $ok = [System.Windows.Forms.Button]::new()
  $ok.Text = 'Continuar'
  $ok.SetBounds(306, 91, 100, 28)
  $ok.Add_Click({ $form.DialogResult = [System.Windows.Forms.DialogResult]::OK; $form.Close() })
  $form.Controls.AddRange(@($label, $input, $ok))
  $form.AcceptButton = $ok
  try {
    if ($form.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { throw 'Entrada da senha cancelada.' }
    return ConvertTo-SecureString -String $input.Text -AsPlainText -Force
  } finally {
    $input.Clear()
    $form.Dispose()
  }
}

try {
  $password = if ($Gui) { Read-LocalCertificatePassword } else { Read-Host 'Digite a senha do certificado A1 (ela nao aparece na tela)' -AsSecureString }
  $passwordText = [System.Net.NetworkCredential]::new('', $password).Password
  $flags = [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::Exportable -bor [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet
  $certificates = [System.Security.Cryptography.X509Certificates.X509Certificate2Collection]::new()
  $certificates.Import((Resolve-Path -LiteralPath $PfxPath).Path, $passwordText, $flags)
  $passwordText = $null
  $password.Dispose()
  $password = $null

  $leaf = @($certificates | Where-Object HasPrivateKey)[0]
  if (-not $leaf) { throw 'O PFX nao contem uma chave privada.' }
  if ($leaf.Subject -notmatch '21615084\d{6}') { throw 'O certificado nao pertence a raiz CNPJ da Lider (21615084).' }
  if ($leaf.NotAfter -le (Get-Date)) { throw 'O certificado A1 esta vencido.' }
  if ($leaf.NotAfter -lt (Get-Date).AddDays(30)) { Write-Warning "O certificado vence em $($leaf.NotAfter.ToString('dd/MM/yyyy')). Providencie a renovacao." }

  $privateKey = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($leaf)
  if (-not $privateKey) { throw 'Este certificado nao usa chave RSA; a exportacao precisa ser adaptada.' }
  $keyPem = $privateKey.ExportPkcs8PrivateKeyPem()
  $chain = @($leaf.ExportCertificatePem())
  foreach ($item in $certificates) {
    if ($item.Thumbprint -ne $leaf.Thumbprint) { $chain += $item.ExportCertificatePem() }
  }

  $tempDir = Join-Path $env:TEMP ('lider-nfe-' + [guid]::NewGuid().ToString('N'))
  [void][System.IO.Directory]::CreateDirectory($tempDir)
  $certPath = Join-Path $tempDir 'cert.pem'
  $keyPath = Join-Path $tempDir 'key.pem'
  [System.IO.File]::WriteAllText($certPath, ($chain -join [Environment]::NewLine), [System.Text.UTF8Encoding]::new($false))
  [System.IO.File]::WriteAllText($keyPath, $keyPem, [System.Text.UTF8Encoding]::new($false))
  $keyPem = $null

  Write-Host "Certificado da Lider: valido ate $($leaf.NotAfter.ToString('dd/MM/yyyy')). Enviando ao cofre de certificados da Cloudflare..."
  & pnpm exec wrangler mtls-certificate upload --cert $certPath --key $keyPath --name 'lider-nfe-a1'
  if ($LASTEXITCODE -ne 0) { throw 'A Cloudflare nao aceitou o certificado.' }
} finally {
  if ($privateKey) { $privateKey.Dispose() }
  if ($password) { $password.Dispose() }
  $passwordText = $null
  if ($keyPath -and [System.IO.File]::Exists($keyPath)) { [System.IO.File]::Delete($keyPath) }
  if ($certPath -and [System.IO.File]::Exists($certPath)) { [System.IO.File]::Delete($certPath) }
  if ($tempDir -and [System.IO.Directory]::Exists($tempDir)) { [System.IO.Directory]::Delete($tempDir, $false) }
}
