#!/usr/bin/env pwsh
# ============================================================================
# KIRANAASSIST POSTGRESQL 17 MIGRATION TEST RUNNER
# Applies all 15 pending migrations in exact documented order.
# Verifies each migration completes successfully.
# ============================================================================

$PG_BIN = "C:\Program Files\PostgreSQL\17\bin"
$PG_HOST = "127.0.0.1"
$PG_PORT = "54321"
$PG_USER = "postgres"
$PG_DB = "kirana_test"
$MIGRATIONS_DIR = "D:\piyush workspace\supabase\migrations"

$migrations = @(
    "20261116_member_management.sql",
    "20261117_member_security_remediation.sql",
    "20261119_fractional_stock.sql",
    "20261119_procurement_grn_unit_aware.sql",
    "20261119_unit_aware_foundation.sql",
    "20261120_pos_smart_billing_unit_aware.sql",
    "20261120_tiered_pricing_engine.sql",
    "20261122_phase4_1_architecture_hardening.sql",
    "20261122_phase4_2_pricing_offline_hardening.sql",
    "20261123_phase4_3_final_security_hardening.sql",
    "20261124_phase_4_4_security_hardening.sql",
    "20261125_phase_4_4_1_security_corrections.sql",
    "20261126_phase_4_4_1_security_closure.sql",
    "20261127_phase_4_4_1_2_security_corrections.sql",
    "20261128_phase_4_4_1_3_security_remediation.sql"
)

$results = @()

foreach ($m in $migrations) {
    $path = Join-Path $MIGRATIONS_DIR $m
    $start = Get-Date
    Write-Host "=== Applying migration: $m ===" -ForegroundColor Cyan
    
    $ps = Start-Process -FilePath (Join-Path $PG_BIN "psql.exe") `
        -ArgumentList "-h", $PG_HOST, "-p", $PG_PORT, "-U", $PG_USER, "-d", $PG_DB, "-f", $path `
        -NoNewWindow -PassThru -Wait -RedirectStandardOutput "$env:TEMP\mig_out.txt" -RedirectStandardError "$env:TEMP\mig_err.txt"
    
    $exitCode = $ps.ExitCode
    $end = Get-Date
    $duration = ($end - $start).TotalSeconds
    
    $out = Get-Content "$env:TEMP\mig_out.txt" -Raw -ErrorAction SilentlyContinue
    $err = Get-Content "$env:TEMP\mig_err.txt" -Raw -ErrorAction SilentlyContinue
    
    # Check for success: exit code 0, or COMMIT present with no uncaught ERROR
    $hasCommit = $out -like "*COMMIT*"
    $hasUncaughtError = $err -like "*ERROR*" -or $out -like "*ERROR:*"
    
    # psql exit code 1 with NOTICEs is OK if COMMIT is present
    $success = $hasCommit -and -not $hasUncaughtError
    
    $result = [PSCustomObject]@{
        Migration = $m
        ExitCode = $exitCode
        DurationSec = [math]::Round($duration, 2)
        Success = $success
        Output = $out
        Errors = $err
    }
    $results += $result
    
    if ($success) {
        Write-Host "  SUCCESS ($duration seconds)" -ForegroundColor Green
    } else {
        Write-Host "  FAILED (exit code: $exitCode)" -ForegroundColor Red
        if ($err) { Write-Host "  STDERR: $err" -ForegroundColor Red }
    }
    Write-Host ""
}

# Summary
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "MIGRATION TEST SUMMARY" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
$passed = 0
$failed = 0
foreach ($r in $results) {
    if ($r.Success) { $passed++ } else { $failed++ }
    Write-Host ("{0}: {1} ({2}s)" -f $r.Migration, if($r.Success){'PASS'}else{'FAIL'}, $r.DurationSec)
}
Write-Host "Total: $($results.Count) | Passed: $passed | Failed: $failed" -ForegroundColor Cyan

if ($failed -gt 0) {
    Write-Host "SOME MIGRATIONS FAILED!" -ForegroundColor Red
    exit 1
} else {
    Write-Host "ALL MIGRATIONS PASSED!" -ForegroundColor Green
    exit 0
}
