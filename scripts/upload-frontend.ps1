param([switch]$Pages)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path 'out').Path
$items = Get-Content '.deployment-tools/upload-manifest.json' -Raw | ConvertFrom-Json
$uploaded = 0
foreach ($item in $items) {
  $isPage = $item.key.EndsWith('.html') -or $item.key.EndsWith('.txt')
  if ($isPage -ne [bool]$Pages) { continue }
  $file = [IO.Path]::GetFullPath((Join-Path $root $item.key))
  if (!$file.StartsWith($root + [IO.Path]::DirectorySeparatorChar)) { throw 'Invalid export path' }
  Invoke-WebRequest -Uri $item.url -Method Put -InFile $file -ContentType $item.contentType | Out-Null
  $uploaded++
}
Write-Output "Uploaded $uploaded frontend files"
