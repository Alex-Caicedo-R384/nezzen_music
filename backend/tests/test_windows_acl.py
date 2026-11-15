"""Aceptación Windows: la DACL debe corregir permisos importados inseguros."""
import os
from pathlib import Path
import subprocess

import pytest


@pytest.mark.skipif(os.name != "nt", reason="requiere DACL y PowerShell nativos")
def test_installer_removes_explicit_everyone_acl_from_imported_data(tmp_path):
    child = tmp_path / "secrets" / "accounts"
    child.mkdir(parents=True)
    (child / "synthetic.json").write_text("synthetic, no credentials")
    subprocess.run(["icacls.exe", str(child), "/inheritance:r", "/grant", "*S-1-1-0:(OI)(CI)F"], check=True)
    script = Path(__file__).resolve().parents[2] / "desktop/windows/protect-data.ps1"
    subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(script),
                    "-DataPath", str(tmp_path)], check=True)
    verify = r"""
    $ErrorActionPreference = 'Stop'
    $allowed = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18')
    $items = @(Get-Item -LiteralPath $env:NEZZEN_ACL_TEST_DIR) + @(Get-ChildItem -LiteralPath $env:NEZZEN_ACL_TEST_DIR -Recurse)
    foreach ($item in $items) {
        $acl = Get-Acl -LiteralPath $item.FullName
        $rules = @($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
        if ($rules.Count -ne 2) { throw 'Unexpected ACL count' }
        foreach ($rule in $rules) {
            if ($rule.IdentityReference.Value -notin $allowed) { throw 'Unexpected identity' }
        }
    }
    """
    subprocess.run(["powershell.exe", "-NoProfile", "-Command", verify],
                   env={**os.environ, "NEZZEN_ACL_TEST_DIR": str(tmp_path)}, check=True)
