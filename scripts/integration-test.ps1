param([int]$Port = 2030, [switch]$KeepServer)
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$REPO  = "C:\Users\ULTRAPC\Documents\GitHub\graph-email-processor"
$BASE  = "http://localhost:$Port"
$GRAPH = "emailProcessor"
$PASS  = 0
$FAIL  = 0

function Write-Pass { param([string]$n) Write-Host "  [PASS] $n" -ForegroundColor Green; $script:PASS++ }
function Write-Fail { param([string]$n,[string]$d) Write-Host "  [FAIL] $n -- $d" -ForegroundColor Red; $script:FAIL++ }

function Wait-ServerReady {
  param([string]$url,[int]$max=60)
  $dl = (Get-Date).AddSeconds($max)
  while ((Get-Date) -lt $dl) {
    try { $r = Invoke-RestMethod "$url/ok" -TimeoutSec 2 -ErrorAction Stop; if ($r.ok -eq $true) { return $true } } catch {}
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Invoke-GraphRun {
  param([hashtable]$graphInput,[int]$timeout=120)
  $t = Invoke-RestMethod "$BASE/threads" -Method POST -ContentType "application/json" -Body "{}" -TimeoutSec 10
  $b = @{ assistant_id=$GRAPH; input=$graphInput } | ConvertTo-Json -Depth 8
  return Invoke-RestMethod "$BASE/threads/$($t.thread_id)/runs/wait" -Method POST -ContentType "application/json" -Body $b -TimeoutSec $timeout
}

Write-Host ""
Write-Host "-----------------------------------------------------------" -ForegroundColor Cyan
Write-Host "  graph-email-processor -- LangGraph API Integration Tests" -ForegroundColor Cyan
Write-Host "-----------------------------------------------------------" -ForegroundColor Cyan
Write-Host ""
Write-Host "  Starting langgraph dev on port $Port..." -ForegroundColor DarkGray

$serverJob = Start-Job -ScriptBlock {
  param($repo,$port)
  Set-Location $repo
  npx @langchain/langgraph-cli dev --port $port --no-browser 2>&1
} -ArgumentList $REPO,$Port

if (-not (Wait-ServerReady $BASE)) {
  Write-Host "  [ERROR] Server failed to start" -ForegroundColor Red
  Stop-Job $serverJob -PassThru | Remove-Job -Force
  exit 1
}
Write-Host "  Server ready" -ForegroundColor DarkGray
Write-Host ""
Write-Host "  Running tests..." -ForegroundColor DarkGray
Write-Host ""

# Test 1: Newsletter auto-archive (fast path, no LLM classification)
try {
  $email = "From: newsletter@techdigest.io`nTo: user@company.com`nSubject: Weekly Tech Digest -- AI Tools and News`n`nHere is your weekly digest with 5 curated articles.`n`nUnsubscribe | Manage Preferences"
  $r = Invoke-GraphRun -graphInput @{ rawEmail=$email; replyDraftEnabled=$false; clientId="api-test" }
  if ($r.phase -eq "route-connector" -and ($r.priority -eq "low" -or $r.priority -eq "archive") -and $r.emailClass -eq "newsletter") {
    Write-Pass "1. Newsletter archive -- phase=$($r.phase) priority=$($r.priority) class=$($r.emailClass)"
  } else {
    Write-Fail "1. Newsletter archive" "phase=$($r.phase) priority=$($r.priority) class=$($r.emailClass)"
  }
} catch { Write-Fail "1. Newsletter archive" $_.Exception.Message }

Start-Sleep -Seconds 3

# Test 2: Normal business email extracts action items
try {
  $email = "From: john.smith@partner.com`nTo: team@company.com`nSubject: Q2 roadmap review meeting`n`nHi,`n`nCould we schedule a 30-minute call next week to review the Q2 roadmap?`nPlease confirm availability by Thursday.`n`nThanks, John"
  $r = Invoke-GraphRun -graphInput @{ rawEmail=$email; replyDraftEnabled=$false; clientId="api-test" }
  $actions = @($r.actionItems)
  if ($r.phase -eq "route-connector" -and $actions.Count -gt 0) {
    Write-Pass "2. Business email actions -- phase=$($r.phase) priority=$($r.priority) actions=$($actions.Count)"
  } else {
    Write-Fail "2. Business email actions" "phase=$($r.phase) priority=$($r.priority) actions=$($actions.Count)"
  }
} catch { Write-Fail "2. Business email actions" $_.Exception.Message }

Start-Sleep -Seconds 3

# Test 3: Urgent client email with draft reply (run last -- composeDraftReply can cause server restart after response)
try {
  $email = "From: sarah.chen@enterprise-client.com`nTo: support@company.com`nSubject: CRITICAL: Production system down`n`nHi,`n`nOur production environment has been down since 8am. We are losing revenue per hour.`nI need someone on a call within 30 minutes. Please escalate immediately.`n`nSarah Chen, VP Technology"
  $r = Invoke-GraphRun -graphInput @{ rawEmail=$email; replyDraftEnabled=$true; clientId="api-test" }
  $actions = @($r.actionItems)
  if ($r.phase -eq "route-connector" -and $r.priority -eq "urgent" -and $actions.Count -gt 0 -and $r.draftReply.Length -gt 50) {
    Write-Pass "3. Urgent email + draft -- phase=$($r.phase) priority=$($r.priority) actions=$($actions.Count)"
  } else {
    Write-Fail "3. Urgent email + draft" "phase=$($r.phase) priority=$($r.priority) actions=$($actions.Count) draft.len=$($r.draftReply.Length)"
  }
} catch { Write-Fail "3. Urgent email + draft" $_.Exception.Message }

Write-Host ""
Write-Host "-----------------------------------------------------------" -ForegroundColor Cyan
$color = if ($FAIL -eq 0) { "Green" } else { "Red" }
Write-Host ("  Results: {0}/{1} passed" -f $PASS,($PASS+$FAIL)) -ForegroundColor $color
Write-Host "-----------------------------------------------------------" -ForegroundColor Cyan
Write-Host ""

if (-not $KeepServer) {
  Stop-Job $serverJob -PassThru | Remove-Job -Force 2>$null
  Get-NetTCPConnection -LocalPort $Port -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique |
    ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
}
exit $(if ($FAIL -eq 0) { 0 } else { 1 })