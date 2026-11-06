$ErrorActionPreference = 'Stop'
$dockerExe = 'C:\Users\yadav\AppData\Local\Programs\DockerDesktop\resources\bin\docker.exe'
$awsExe = 'C:\Users\yadav\AppData\Local\Programs\Amazon\AWSCLIV2\aws.exe'
$registry = '849705312353.dkr.ecr.us-east-1.amazonaws.com'
$tag = 'iam-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
$target = "$registry/daily-pour-images-score:$tag"
$taskConfig = Join-Path ([IO.Path]::GetTempPath()) ('daily-pour-ecr-' + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $taskConfig | Out-Null
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
& icacls.exe $taskConfig /inheritance:r /grant:r "${identity}:(OI)(CI)F" | Out-Null
try {
  # Credential goes directly between processes and never into terminal output.
  & $awsExe ecr get-login-password --profile daily-pour --region us-east-1 | & $dockerExe --config $taskConfig --host npipe:////./pipe/dockerDesktopLinuxEngine login --username AWS --password-stdin $registry
  if ($LASTEXITCODE -ne 0) { throw 'Registry login failed' }
  & $dockerExe --config $taskConfig --host npipe:////./pipe/dockerDesktopLinuxEngine tag daily-pour-score:local $target
  if ($LASTEXITCODE -ne 0) { throw 'Image tagging failed' }
  & $dockerExe --config $taskConfig --host npipe:////./pipe/dockerDesktopLinuxEngine push $target
  if ($LASTEXITCODE -ne 0) { throw 'Image upload failed' }
  Set-Content -LiteralPath 'infra/score-image-tag.txt' -Value $tag
} finally {
  $resolved = [IO.Path]::GetFullPath($taskConfig)
  $temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
  if (!$resolved.StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase) -or !(Split-Path $resolved -Leaf).StartsWith('daily-pour-ecr-')) { throw 'Unsafe temporary credential cleanup path' }
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
