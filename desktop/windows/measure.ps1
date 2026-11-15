[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][int]$NezzenProcessId,
    [int[]]$BrowserProcessIds = @(),
    [ValidateRange(1,3600)][int]$Seconds = 30
)
$ErrorActionPreference = 'Stop'
# Solo lectura: no abre la app, reproduce, sincroniza ni cambia preferencias.
$ids = @($NezzenProcessId) + $BrowserProcessIds
$results = foreach ($processId in $ids) {
    $proc = Get-Process -Id $processId
    [PSCustomObject]@{ Id=$processId; Name=$proc.ProcessName; StartCpu=$proc.CPU; Rss=@(); Private=@() }
}
$watch = [Diagnostics.Stopwatch]::StartNew()
for ($i=0; $i -lt $Seconds; $i++) {
    Start-Sleep -Seconds 1
    foreach ($row in $results) {
        $proc = Get-Process -Id $row.Id
        $row.Rss += $proc.WorkingSet64
        $row.Private += $proc.PrivateMemorySize64
    }
}
$elapsed = $watch.Elapsed.TotalSeconds
$results | ForEach-Object {
    $proc = Get-Process -Id $_.Id
    [PSCustomObject]@{
        Id=$_.Id; Process=$_.Name; Seconds=[Math]::Round($elapsed,2)
        MeanWorkingSetMiB=[Math]::Round(($_.Rss | Measure-Object -Average).Average / 1MB,2)
        PeakWorkingSetMiB=[Math]::Round(($_.Rss | Measure-Object -Maximum).Maximum / 1MB,2)
        MeanPrivateMiB=[Math]::Round(($_.Private | Measure-Object -Average).Average / 1MB,2)
        CpuPercentOneCore=[Math]::Round(100 * ($proc.CPU - $_.StartCpu) / $elapsed,3)
    }
} | ConvertTo-Json
