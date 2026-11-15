[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$DataPath)
$ErrorActionPreference = 'Stop'
# DACL exacta, incluidos hijos importados con permisos explícitos o sin herencia.
# No seguir enlaces que pudieran cambiar permisos fuera del directorio de datos.
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$system = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$items = @((Get-Item -LiteralPath $DataPath -Force)) + @(Get-ChildItem -LiteralPath $DataPath -Recurse -Force)
foreach ($item in $items) {
    if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
        throw 'La carpeta de datos contiene un enlace. Usa un directorio local sin enlaces.'
    }
}
foreach ($item in $items) {
    if ($item.PSIsContainer) {
        $acl = [System.Security.AccessControl.DirectorySecurity]::new()
        $inherit = [System.Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'
    } else {
        $acl = [System.Security.AccessControl.FileSecurity]::new()
        $inherit = [System.Security.AccessControl.InheritanceFlags]::None
    }
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($sid in @($identity, $system)) {
        $rule = [System.Security.AccessControl.FileSystemAccessRule]::new(
            $sid, [System.Security.AccessControl.FileSystemRights]::FullControl,
            $inherit, [System.Security.AccessControl.PropagationFlags]::None,
            [System.Security.AccessControl.AccessControlType]::Allow)
        $acl.AddAccessRule($rule)
    }
    # Persistir solo la DACL modificada, sin intentar cambiar la SACL de auditoría
    # (Set-Acl puede exigir SeSecurityPrivilege a usuarios sin administrador).
    if ($item.PSIsContainer) {
        [System.IO.Directory]::SetAccessControl($item.FullName, $acl)
    } else {
        [System.IO.File]::SetAccessControl($item.FullName, $acl)
    }
}
