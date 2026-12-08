<#
  Lanzador local del Sistema de Almacén (Windows PowerShell 5.1, ya incluido en Windows).

  Qué hace:
    1. Busca la carpeta raíz del sistema (primero G:\Mi unidad, luego otras unidades de
       Google Drive) y la valida con llave_sistema.dat, BASE_DATOS y el HTML.
    2. Si Google Drive todavía no montó la unidad (por ejemplo, justo después de encender),
       muestra "Esperando Google Drive…" y reintenta en lugar de fallar.
    3. Sirve el sistema en http://127.0.0.1:<puerto>/ (solo este equipo, sin abrir puertos
       a la red, sin permisos de administrador) y lee/escribe BASE_DATOS directamente en el
       disco: el navegador ya no necesita elegir carpeta ni pedir permiso.
    4. Abre el sistema en una ventana propia (modo aplicación de Edge o Chrome).

  Uso normal: acceso directo "Sistema Almacén" del escritorio (lo crea Instalar_Lanzador.bat).
  Variables opcionales: ALMACEN_MODO = 'ventana' (predeterminado) | 'inicio' (solo servidor).
#>

$ErrorActionPreference = 'Stop'
Set-StrictMode -Off

# ---------------------------------------------------------------------------------------
# Estado compartido (un solo hashtable para evitar problemas de ámbito al ejecutarse
# como bloque de script; las funciones lo leen y modifican, nunca lo reasignan).
# ---------------------------------------------------------------------------------------
$ALM = @{
    version        = '1.4.0'
    appDir         = (Join-Path $env:LOCALAPPDATA 'SistemaAlmacen')
    raiz           = $null
    raizFull       = $null
    intentos       = 0
    ultimaBusqueda = [DateTime]::MinValue
    ultimaValidez  = [DateTime]::MinValue
    escrituraOk    = $null
    escrituraEn    = [DateTime]::MinValue
    driveOk        = $null
    driveEn        = [DateTime]::MinValue
    ultimoError    = ''
    config         = $null
    puerto         = 47811
    rutasProbadas  = @()
}
$ALM.configPath = Join-Path $ALM.appDir 'config.json'
$ALM.logPath = Join-Path $ALM.appDir 'lanzador.log'
if (-not (Test-Path -LiteralPath $ALM.appDir)) { New-Item -ItemType Directory -Path $ALM.appDir -Force | Out-Null }

$UTF8 = New-Object System.Text.UTF8Encoding($false)
$RESERVADAS = @('BASE_DATOS', 'SALIDA_DIGITAL', 'SALIDA_MANUAL', 'LISTA_CATALOGO', 'addons', 'herramientas', 'recursos', 'PLANTILLAS_SISTEMA', 'ARCHIVO_INVENTARIOS_AGUAS')
$PREFIJO_TMP = '.~almacen_'

function Write-Log([string]$mensaje) {
    try {
        if ((Test-Path -LiteralPath $ALM.logPath) -and ((Get-Item -LiteralPath $ALM.logPath).Length -gt 1MB)) {
            Move-Item -LiteralPath $ALM.logPath -Destination ($ALM.logPath + '.anterior') -Force
        }
        $linea = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + '  ' + $mensaje + "`r`n"
        [System.IO.File]::AppendAllText($ALM.logPath, $linea, $UTF8)
    } catch { }
}

# ---------------------------------------------------------------------------------------
# Configuración (%LOCALAPPDATA%\SistemaAlmacen\config.json)
# ---------------------------------------------------------------------------------------
function Get-Config {
    $cfg = @{
        puerto          = 47811
        archivoHtml     = 'Sistema_Almacen_Offline.html'
        rutasPreferidas = @('G:\Mi unidad', 'G:\My Drive')
        raiz            = ''
        origen          = ''
        navegador       = 'auto'
    }
    if (Test-Path -LiteralPath $ALM.configPath) {
        try {
            $json = [System.IO.File]::ReadAllText($ALM.configPath, $UTF8) | ConvertFrom-Json
            foreach ($p in $json.PSObject.Properties) { $cfg[$p.Name] = $p.Value }
        } catch { Write-Log ('config.json no se pudo leer: ' + $_.Exception.Message) }
    }
    if (-not $cfg.rutasPreferidas) { $cfg.rutasPreferidas = @('G:\Mi unidad', 'G:\My Drive') }
    $ALM.config = $cfg
    try { $ALM.puerto = [int]$cfg.puerto } catch { $ALM.puerto = 47811 }
}

function Save-Config {
    try {
        $texto = ConvertTo-JsonSimple $ALM.config
        [System.IO.File]::WriteAllText($ALM.configPath, $texto, $UTF8)
    } catch { Write-Log ('No se pudo guardar config.json: ' + $_.Exception.Message) }
}

# ---------------------------------------------------------------------------------------
# JSON propio (predecible en PowerShell 5.1)
# ---------------------------------------------------------------------------------------
function Escape-Json([string]$texto) {
    if ($null -eq $texto) { return '' }
    $sb = New-Object System.Text.StringBuilder ($texto.Length + 8)
    foreach ($ch in $texto.ToCharArray()) {
        $code = [int]$ch
        if ($ch -eq '"') { [void]$sb.Append('\"') }
        elseif ($ch -eq '\') { [void]$sb.Append('\\') }
        elseif ($code -eq 10) { [void]$sb.Append('\n') }
        elseif ($code -eq 13) { [void]$sb.Append('\r') }
        elseif ($code -eq 9) { [void]$sb.Append('\t') }
        elseif ($code -lt 32) { [void]$sb.Append(('\u{0:x4}' -f $code)) }
        else { [void]$sb.Append($ch) }
    }
    return $sb.ToString()
}

function ConvertTo-JsonSimple($v) {
    if ($null -eq $v) { return 'null' }
    if ($v -is [bool]) { if ($v) { return 'true' } else { return 'false' } }
    if ($v -is [int] -or $v -is [long] -or $v -is [double] -or $v -is [decimal] -or $v -is [single] -or $v -is [int16] -or $v -is [uint32] -or $v -is [uint64]) {
        return [string]::Format([System.Globalization.CultureInfo]::InvariantCulture, '{0}', $v)
    }
    if ($v -is [string]) { return '"' + (Escape-Json $v) + '"' }
    if ($v -is [System.Collections.IDictionary]) {
        $partes = New-Object System.Collections.Generic.List[string]
        foreach ($k in @($v.Keys)) { $partes.Add('"' + (Escape-Json ([string]$k)) + '":' + (ConvertTo-JsonSimple $v[$k])) }
        return '{' + [string]::Join(',', $partes) + '}'
    }
    if ($v -is [System.Management.Automation.PSCustomObject]) {
        $partes = New-Object System.Collections.Generic.List[string]
        foreach ($p in $v.PSObject.Properties) { $partes.Add('"' + (Escape-Json $p.Name) + '":' + (ConvertTo-JsonSimple $p.Value)) }
        return '{' + [string]::Join(',', $partes) + '}'
    }
    if ($v -is [System.Collections.IEnumerable]) {
        $partes = New-Object System.Collections.Generic.List[string]
        foreach ($x in $v) { $partes.Add((ConvertTo-JsonSimple $x)) }
        return '[' + [string]::Join(',', $partes) + ']'
    }
    return '"' + (Escape-Json ([string]$v)) + '"'
}

# ---------------------------------------------------------------------------------------
# Detección de la carpeta raíz
# ---------------------------------------------------------------------------------------
function Test-Raiz([string]$p) {
    if ([string]::IsNullOrWhiteSpace($p)) { return $false }
    try {
        if (-not [System.IO.Directory]::Exists($p)) { return $false }
        if (-not [System.IO.File]::Exists([System.IO.Path]::Combine($p, 'llave_sistema.dat'))) { return $false }
        if (-not [System.IO.Directory]::Exists([System.IO.Path]::Combine($p, 'BASE_DATOS'))) { return $false }
        if (-not [System.IO.File]::Exists([System.IO.Path]::Combine($p, [string]$ALM.config.archivoHtml))) { return $false }
        return $true
    } catch { return $false }
}

function Find-EnBase([string]$base, [int]$profundidad) {
    if ([string]::IsNullOrWhiteSpace($base)) { return $null }
    $ALM.rutasProbadas += $base
    if (-not [System.IO.Directory]::Exists($base)) { return $null }
    if (Test-Raiz $base) { return $base }
    if ($profundidad -le 0) { return $null }
    $subs = @()
    try { $subs = @([System.IO.Directory]::GetDirectories($base)) } catch { return $null }
    # Primero las carpetas cuyo nombre se parece a "Sistema_Almacen".
    $subs = @($subs | Sort-Object @{ Expression = { if ([System.IO.Path]::GetFileName($_) -match 'almac') { 0 } else { 1 } } }, @{ Expression = { $_ } })
    foreach ($sub in $subs) {
        $hoja = [System.IO.Path]::GetFileName($sub)
        if ($RESERVADAS -contains $hoja -or $hoja.StartsWith('.') -or $hoja.StartsWith('$')) { continue }
        if (Test-Raiz $sub) { return $sub }
    }
    if ($profundidad -ge 2) {
        foreach ($sub in $subs) {
            $hoja = [System.IO.Path]::GetFileName($sub)
            if ($RESERVADAS -contains $hoja -or $hoja.StartsWith('.') -or $hoja.StartsWith('$')) { continue }
            $r = Find-EnBase $sub ($profundidad - 1)
            if ($r) { return $r }
        }
    }
    return $null
}

function Find-Raiz {
    $ALM.intentos++
    $ALM.ultimaBusqueda = Get-Date
    $ALM.rutasProbadas = @()
    # 1) La última ubicación válida.
    if (Test-Raiz ([string]$ALM.config.raiz)) { return [string]$ALM.config.raiz }
    # 2) Rutas preferidas: G:\Mi unidad (y G:\My Drive).
    foreach ($base in @($ALM.config.rutasPreferidas)) {
        $r = Find-EnBase ([string]$base) 2
        if ($r) { return $r }
    }
    # 3) La carpeta desde donde se instaló el lanzador.
    if (Test-Raiz ([string]$ALM.config.origen)) { return [string]$ALM.config.origen }
    # 4) Cualquier otra unidad con "Mi unidad" / "My Drive" (por si Drive usa otra letra).
    foreach ($letra in [char[]]'DEFGHIJKLMNOPQRSTUVWXYZ') {
        foreach ($nombre in @('Mi unidad', 'My Drive')) {
            $base = ([string]$letra) + ':\' + $nombre
            if (@($ALM.config.rutasPreferidas) -contains $base) { continue }
            $r = Find-EnBase $base 2
            if ($r) { return $r }
        }
    }
    # 5) Carpetas locales de versiones anteriores de Google Drive.
    foreach ($base in @((Join-Path $env:USERPROFILE 'Google Drive'), (Join-Path $env:USERPROFILE 'Mi unidad'), (Join-Path $env:USERPROFILE 'My Drive'))) {
        $r = Find-EnBase $base 2
        if ($r) { return $r }
    }
    return $null
}

function Set-Raiz([string]$ruta) {
    $full = [System.IO.Path]::GetFullPath($ruta).TrimEnd('\')
    $ALM.raiz = $full
    $ALM.raizFull = $full
    $ALM.ultimaValidez = Get-Date
    $ALM.escrituraOk = $null
    if ([string]$ALM.config.raiz -ne $full) {
        $ALM.config.raiz = $full
        Save-Config
    }
    Write-Log ('Carpeta raíz: ' + $full)
    Update-LanzadorLocal
}

function Update-Raiz([bool]$forzar) {
    $ahora = Get-Date
    if ($ALM.raiz) {
        if ($forzar -or ($ahora - $ALM.ultimaValidez).TotalSeconds -ge 20) {
            if (Test-Raiz $ALM.raiz) { $ALM.ultimaValidez = $ahora }
            else {
                Write-Log ('La carpeta raíz dejó de estar disponible: ' + $ALM.raiz)
                $ALM.ultimoError = 'La carpeta ' + $ALM.raiz + ' dejó de estar disponible (¿Google Drive se desconectó?).'
                $ALM.raiz = $null; $ALM.raizFull = $null
            }
        }
    }
    if (-not $ALM.raiz) {
        if ($forzar -or ($ahora - $ALM.ultimaBusqueda).TotalSeconds -ge 3) {
            $r = $null
            try { $r = Find-Raiz } catch { $ALM.ultimoError = $_.Exception.Message }
            if ($r) { Set-Raiz $r; $ALM.ultimoError = '' }
            elseif (-not $ALM.ultimoError) { $ALM.ultimoError = 'Todavía no se encuentra la carpeta del sistema en G:\Mi unidad.' }
        }
    }
}

# Mantiene al día la copia local del lanzador con la versión que viaja en Google Drive.
function Update-LanzadorLocal {
    try {
        if (-not $ALM.raiz) { return }
        $fuente = [System.IO.Path]::Combine($ALM.raiz, 'herramientas\lanzador\Lanzador_Almacen.ps1')
        $destino = Join-Path $ALM.appDir 'Lanzador_Almacen.ps1'
        if (-not [System.IO.File]::Exists($fuente) -or -not [System.IO.File]::Exists($destino)) { return }
        $sha = [System.Security.Cryptography.SHA256]::Create()
        $a = [System.BitConverter]::ToString($sha.ComputeHash([System.IO.File]::ReadAllBytes($fuente)))
        $b = [System.BitConverter]::ToString($sha.ComputeHash([System.IO.File]::ReadAllBytes($destino)))
        $igual = ($a -eq $b)
        if (-not $igual) { [System.IO.File]::Copy($fuente, $destino, $true); Write-Log 'Lanzador local actualizado desde la carpeta sincronizada (aplica al siguiente inicio).' }
    } catch { }
}

function Test-Escritura {
    if (-not $ALM.raiz) { return $false }
    $ahora = Get-Date
    if ($null -ne $ALM.escrituraOk -and ($ahora - $ALM.escrituraEn).TotalSeconds -lt 300) { return $ALM.escrituraOk }
    $ok = $false
    $prueba = [System.IO.Path]::Combine($ALM.raiz, 'BASE_DATOS', ($PREFIJO_TMP + 'prueba_' + $env:COMPUTERNAME + '.tmp'))
    try {
        [System.IO.File]::WriteAllText($prueba, 'ok', $UTF8)
        $ok = ([System.IO.File]::ReadAllText($prueba, $UTF8) -eq 'ok')
    } catch { $ok = $false }
    try { if ([System.IO.File]::Exists($prueba)) { [System.IO.File]::Delete($prueba) } } catch { }
    $ALM.escrituraOk = $ok; $ALM.escrituraEn = $ahora
    return $ok
}

function Test-Drive {
    $ahora = Get-Date
    if ($null -ne $ALM.driveOk -and ($ahora - $ALM.driveEn).TotalSeconds -lt 15) { return $ALM.driveOk }
    $p = Get-Process -Name 'GoogleDriveFS' -ErrorAction SilentlyContinue
    $ALM.driveOk = [bool]$p; $ALM.driveEn = $ahora
    return $ALM.driveOk
}

function Get-Conflictos {
    $lista = New-Object System.Collections.Generic.List[string]
    if (-not $ALM.raiz) { return , $lista.ToArray() }
    try {
        $dir = [System.IO.Path]::Combine($ALM.raiz, 'BASE_DATOS')
        foreach ($f in [System.IO.Directory]::GetFiles($dir, '*.json')) {
            $n = [System.IO.Path]::GetFileName($f)
            if ($n -match '\(\d+\)\.json$' -or $n -match '(?i)conflict') { $lista.Add($n) }
        }
    } catch { }
    return , $lista.ToArray()
}

function Get-Estado([bool]$forzar) {
    Update-Raiz $forzar
    if ($forzar) { $ALM.escrituraOk = $null }
    $e = [ordered]@{
        lanzador  = 'SistemaAlmacen'
        version   = $ALM.version
        ok        = $false
        raiz      = $ALM.raiz
        nombre    = $null
        llave     = $false
        baseDatos = $false
        usuarios  = $false
        escritura = $false
        drive     = (Test-Drive)
        esperando = $true
        intentos  = $ALM.intentos
        conflictos = @()
        archivoHtml = [string]$ALM.config.archivoHtml
        equipo    = $env:COMPUTERNAME
        mensaje   = ''
    }
    if ($ALM.raiz) {
        $e.nombre = [System.IO.Path]::GetFileName($ALM.raiz)
        if (-not $e.nombre) { $e.nombre = $ALM.raiz }
        $e.esperando = $false
        $e.llave = [System.IO.File]::Exists([System.IO.Path]::Combine($ALM.raiz, 'llave_sistema.dat'))
        $e.baseDatos = [System.IO.Directory]::Exists([System.IO.Path]::Combine($ALM.raiz, 'BASE_DATOS'))
        $e.usuarios = [System.IO.File]::Exists([System.IO.Path]::Combine($ALM.raiz, 'BASE_DATOS\usuarios.json'))
        $e.escritura = Test-Escritura
        $e.conflictos = Get-Conflictos
        $e.ok = ($e.llave -and $e.baseDatos -and $e.escritura)
        if (-not $e.escritura) { $e.mensaje = 'Se encontró la carpeta, pero no se pudo escribir en ella. Revisa que Google Drive esté sincronizando y que la carpeta esté "disponible sin conexión".' }
    } else {
        $e.mensaje = $ALM.ultimoError
        if (-not $e.drive) { $e.mensaje = 'Google Drive no está en ejecución en este equipo. Ábrelo y espera a que aparezca la unidad G:.' }
    }
    return $e
}

# ---------------------------------------------------------------------------------------
# Rutas seguras dentro de la carpeta raíz
# ---------------------------------------------------------------------------------------
function Resolve-Ruta([string]$rel) {
    if (-not $ALM.raiz) { throw (New-Object System.IO.DirectoryNotFoundException('La carpeta raíz no está disponible.')) }
    $rel = [string]$rel
    $rel = $rel.Replace('\', '/').Trim('/')
    if ($rel -eq '') { return $ALM.raiz }
    $partes = $rel.Split('/')
    $invalidos = [System.IO.Path]::GetInvalidFileNameChars()
    foreach ($p in $partes) {
        if ($p -eq '' -or $p -eq '.' -or $p -eq '..') { throw (New-Object System.ArgumentException('Ruta no válida.')) }
        if ($p.IndexOfAny($invalidos) -ge 0) { throw (New-Object System.ArgumentException('Ruta no válida: ' + $p)) }
    }
    $full = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($ALM.raiz, [string]::Join('\', $partes)))
    $base = $ALM.raiz.TrimEnd('\') + '\'
    if (-not $full.StartsWith($base, [System.StringComparison]::OrdinalIgnoreCase)) { throw (New-Object System.ArgumentException('Ruta fuera de la carpeta del sistema.')) }
    return $full
}

function Get-UnixMs([datetime]$utc) {
    return [long](($utc - (New-Object DateTime(1970, 1, 1, 0, 0, 0, [DateTimeKind]::Utc))).TotalMilliseconds)
}

$MIME = @{
    '.html' = 'text/html; charset=utf-8'; '.htm' = 'text/html; charset=utf-8'
    '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
    '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'
    '.txt' = 'text/plain; charset=utf-8'; '.md' = 'text/plain; charset=utf-8'
    '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'
    '.gif' = 'image/gif'; '.webp' = 'image/webp'; '.ico' = 'image/x-icon'
    '.woff' = 'font/woff'; '.woff2' = 'font/woff2'; '.ttf' = 'font/ttf'; '.otf' = 'font/otf'
    '.wasm' = 'application/wasm'; '.pdf' = 'application/pdf'; '.xml' = 'application/xml'
    '.mp3' = 'audio/mpeg'; '.ogg' = 'audio/ogg'; '.wav' = 'audio/wav'; '.mp4' = 'video/mp4'; '.webm' = 'video/webm'
    '.zip' = 'application/zip'; '.xlsx' = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
}

function Get-Mime([string]$ruta) {
    $ext = [System.IO.Path]::GetExtension($ruta).ToLowerInvariant()
    if ($MIME.ContainsKey($ext)) { return $MIME[$ext] }
    return 'application/octet-stream'
}

# ---------------------------------------------------------------------------------------
# HTTP mínimo sobre TcpListener (127.0.0.1): no requiere permisos de administrador
# ---------------------------------------------------------------------------------------
$STATUS_TEXT = @{ 200 = 'OK'; 204 = 'No Content'; 302 = 'Found'; 400 = 'Bad Request'; 403 = 'Forbidden'; 404 = 'Not Found'; 405 = 'Method Not Allowed'; 409 = 'Conflict'; 413 = 'Payload Too Large'; 500 = 'Internal Server Error'; 503 = 'Service Unavailable' }

function Send-Head($stream, [int]$status, [string]$tipo, [long]$largo, $extra) {
    $sb = New-Object System.Text.StringBuilder
    $txt = $STATUS_TEXT[$status]; if (-not $txt) { $txt = 'OK' }
    [void]$sb.Append('HTTP/1.1 ' + $status + ' ' + $txt + "`r`n")
    if ($tipo) { [void]$sb.Append('Content-Type: ' + $tipo + "`r`n") }
    [void]$sb.Append('Content-Length: ' + $largo + "`r`n")
    [void]$sb.Append("Cache-Control: no-store`r`n")
    [void]$sb.Append("X-Content-Type-Options: nosniff`r`n")
    [void]$sb.Append("Connection: close`r`n")
    if ($extra) { foreach ($k in @($extra.Keys)) { [void]$sb.Append($k + ': ' + $extra[$k] + "`r`n") } }
    [void]$sb.Append("`r`n")
    $bytes = [System.Text.Encoding]::ASCII.GetBytes($sb.ToString())
    $stream.Write($bytes, 0, $bytes.Length)
}

function Send-Bytes($stream, [int]$status, [string]$tipo, [byte[]]$cuerpo, $extra, [bool]$soloCabecera) {
    if ($null -eq $cuerpo) { $cuerpo = New-Object byte[] 0 }
    Send-Head $stream $status $tipo $cuerpo.Length $extra
    if (-not $soloCabecera -and $cuerpo.Length -gt 0) { $stream.Write($cuerpo, 0, $cuerpo.Length) }
}

function Send-Json($stream, [int]$status, $obj) {
    Send-Bytes $stream $status 'application/json; charset=utf-8' ($UTF8.GetBytes((ConvertTo-JsonSimple $obj))) $null $false
}

function Send-ErrorJson($stream, [int]$status, [string]$tipo, [string]$mensaje) {
    Send-Json $stream $status ([ordered]@{ ok = $false; error = $tipo; mensaje = $mensaje })
}

function Send-Archivo($stream, [string]$full, [bool]$soloCabecera) {
    $fi = New-Object System.IO.FileInfo($full)
    $extra = @{ 'X-Almacen-Mod' = [string](Get-UnixMs $fi.LastWriteTimeUtc) }
    $fs = $null
    $intento = 0
    while ($true) {
        try { $fs = New-Object System.IO.FileStream($full, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, ([System.IO.FileShare]::ReadWrite -bor [System.IO.FileShare]::Delete)); break }
        catch { $intento++; if ($intento -ge 5) { throw }; Start-Sleep -Milliseconds 150 }
    }
    try {
        Send-Head $stream 200 (Get-Mime $full) $fs.Length $extra
        if (-not $soloCabecera) { $fs.CopyTo($stream, 65536) }
    } finally { $fs.Dispose() }
}

function Read-Request($cliente) {
    $stream = $cliente.GetStream()
    $buf = New-Object byte[] 16384
    $ms = New-Object System.IO.MemoryStream
    $fin = -1
    $latin = [System.Text.Encoding]::GetEncoding(28591)
    while ($fin -lt 0) {
        $n = $stream.Read($buf, 0, $buf.Length)
        if ($n -le 0) { return $null }
        $ms.Write($buf, 0, $n)
        $texto = $latin.GetString($ms.GetBuffer(), 0, [int]$ms.Length)
        $fin = $texto.IndexOf("`r`n`r`n")
        if ($fin -lt 0 -and $ms.Length -gt 65536) { throw 'Cabecera HTTP demasiado grande.' }
    }
    $lineas = $texto.Substring(0, $fin).Split([string[]]@("`r`n"), [System.StringSplitOptions]::None)
    $primera = $lineas[0].Split(' ')
    if ($primera.Length -lt 2) { throw 'Solicitud HTTP no válida.' }
    $req = @{ metodo = $primera[0].ToUpperInvariant(); destino = $primera[1]; cabeceras = @{}; cuerpo = $null; stream = $stream }
    for ($i = 1; $i -lt $lineas.Length; $i++) {
        $l = $lineas[$i]; $p = $l.IndexOf(':')
        if ($p -gt 0) { $req.cabeceras[$l.Substring(0, $p).Trim().ToLowerInvariant()] = $l.Substring($p + 1).Trim() }
    }
    $largo = 0
    if ($req.cabeceras.ContainsKey('content-length')) { $largo = [long]$req.cabeceras['content-length'] }
    if ($largo -gt 524288000) { throw 'Cuerpo demasiado grande.' }
    $cuerpo = New-Object byte[] ([int]$largo)
    $yaLeidos = [int]$ms.Length - ($fin + 4)
    if ($yaLeidos -gt $largo) { $yaLeidos = [int]$largo }
    if ($yaLeidos -gt 0) { [System.Array]::Copy($ms.GetBuffer(), $fin + 4, $cuerpo, 0, $yaLeidos) }
    $pos = $yaLeidos
    while ($pos -lt $largo) {
        $n = $stream.Read($cuerpo, $pos, [int][Math]::Min(1048576, $largo - $pos))
        if ($n -le 0) { throw 'La conexión se cerró antes de recibir todos los datos.' }
        $pos += $n
    }
    $req.cuerpo = $cuerpo
    # Ruta y parámetros
    $destino = $req.destino
    $q = $destino.IndexOf('?')
    $rutaUrl = $destino; $consulta = ''
    if ($q -ge 0) { $rutaUrl = $destino.Substring(0, $q); $consulta = $destino.Substring($q + 1) }
    $req.ruta = [System.Uri]::UnescapeDataString($rutaUrl)
    $req.params = @{}
    if ($consulta) {
        foreach ($par in $consulta.Split('&')) {
            if (-not $par) { continue }
            $e = $par.IndexOf('=')
            if ($e -ge 0) { $k = $par.Substring(0, $e); $v = $par.Substring($e + 1) } else { $k = $par; $v = '' }
            $req.params[[System.Uri]::UnescapeDataString($k.Replace('+', ' '))] = [System.Uri]::UnescapeDataString($v.Replace('+', ' '))
        }
    }
    return $req
}

function Test-OrigenPermitido($req) {
    $hostHdr = [string]$req.cabeceras['host']
    $validos = @(('127.0.0.1:' + $ALM.puerto), ('localhost:' + $ALM.puerto))
    if ($validos -notcontains $hostHdr.ToLowerInvariant()) { return $false }
    if ($req.cabeceras.ContainsKey('origin')) {
        $o = ([string]$req.cabeceras['origin']).ToLowerInvariant()
        if ($o -ne ('http://127.0.0.1:' + $ALM.puerto) -and $o -ne ('http://localhost:' + $ALM.puerto)) { return $false }
    }
    return $true
}

# ---------------------------------------------------------------------------
# v1.2.0 · Explorador de PDF propio (sin la ventana "Abrir" de Windows).
# La ventana "Abrir" del navegador se congela en algunas PC ("Utilidades de
# Windows" no responde) por extensiones del Explorador (vista previa de PDF,
# Google Drive). Aquí se lista con .NET directamente: no carga extensiones,
# no genera miniaturas y no descarga archivos de Google Drive al listar.
# ---------------------------------------------------------------------------
function Get-CarpetaShell([string]$guid, [string]$nombreValor, [string]$respaldo) {
    try {
        $v = (Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders' -ErrorAction Stop).$guid
        if (-not $v -and $nombreValor) { $v = (Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders' -ErrorAction Stop).$nombreValor }
        if ($v) { $v = [Environment]::ExpandEnvironmentVariables([string]$v); if ([System.IO.Directory]::Exists($v)) { return $v } }
    } catch { }
    if ($respaldo -and [System.IO.Directory]::Exists($respaldo)) { return $respaldo }
    return $null
}

function Get-LugaresExplorador {
    $lugares = New-Object System.Collections.Generic.List[object]
    $vistos = @{}
    $agregar = {
        param([string]$nombre, [string]$ruta, [string]$icono)
        if (-not $ruta) { return }
        $k = $ruta.TrimEnd('\').ToLowerInvariant()
        if ($vistos.ContainsKey($k)) { return }
        $vistos[$k] = $true
        $lugares.Add([ordered]@{ nombre = $nombre; ruta = $ruta; icono = $icono })
    }
    $perfil = [Environment]::GetFolderPath('UserProfile')
    & $agregar 'Descargas' (Get-CarpetaShell '{374DE290-123F-4565-9164-39C4925E467B}' '' ([System.IO.Path]::Combine($perfil, 'Downloads'))) 'download'
    & $agregar 'Escritorio' ([Environment]::GetFolderPath('Desktop')) 'desktop'
    & $agregar 'Documentos' ([Environment]::GetFolderPath('MyDocuments')) 'folder'
    if ($ALM.raiz) { & $agregar 'Carpeta del sistema' ([string]$ALM.raiz) 'warehouse' }
    foreach ($g in @('G:\Mi unidad', 'G:\My Drive')) { if ([System.IO.Directory]::Exists($g)) { & $agregar 'Google Drive' $g 'cloud' } }
    & $agregar 'Carpeta personal' $perfil 'user'
    foreach ($d in [System.IO.DriveInfo]::GetDrives()) {
        $t = [string]$d.DriveType
        if ($t -eq 'CDRom' -or $t -eq 'NoRootDirectory' -or $t -eq 'Unknown') { continue }
        & $agregar ('Unidad ' + $d.Name.TrimEnd('\')) $d.Name 'hdd'
    }
    return [ordered]@{ ok = $true; lugares = $lugares.ToArray() }
}

function Get-ListadoExplorador([string]$ruta) {
    if (-not $ruta -or -not [System.IO.Path]::IsPathRooted($ruta)) { return [ordered]@{ ok = $false; error = 'TypeError'; mensaje = 'Ruta no válida.' } }
    if (-not [System.IO.Directory]::Exists($ruta)) { return [ordered]@{ ok = $false; error = 'NotFoundError'; mensaje = 'La carpeta no existe o no está disponible.' } }
    $di = New-Object System.IO.DirectoryInfo($ruta)
    $carpetas = New-Object System.Collections.Generic.List[object]
    $archivos = New-Object System.Collections.Generic.List[object]
    $oculto = [System.IO.FileAttributes]::Hidden -bor [System.IO.FileAttributes]::System
    try {
        foreach ($d in $di.EnumerateDirectories()) {
            if (($d.Attributes -band $oculto) -ne 0) { continue }
            if ($d.Name.StartsWith('$') -or $d.Name.StartsWith($PREFIJO_TMP)) { continue }
            $carpetas.Add([ordered]@{ nombre = $d.Name })
            if ($carpetas.Count -ge 3000) { break }
        }
        foreach ($f in $di.EnumerateFiles('*.pdf')) {
            if (($f.Attributes -band $oculto) -ne 0) { continue }
            if (-not $f.Extension.Equals('.pdf', [System.StringComparison]::OrdinalIgnoreCase)) { continue }
            $archivos.Add([ordered]@{ nombre = $f.Name; tam = $f.Length; mod = (Get-UnixMs $f.LastWriteTimeUtc) })
            if ($archivos.Count -ge 3000) { break }
        }
    } catch [System.UnauthorizedAccessException] {
        return [ordered]@{ ok = $false; error = 'NotAllowedError'; mensaje = 'No hay permiso para abrir esa carpeta.' }
    } catch {
        return [ordered]@{ ok = $false; error = 'NotReadableError'; mensaje = ('No se pudo leer la carpeta: ' + $_.Exception.Message) }
    }
    $padre = $null
    if ($di.Parent) { $padre = $di.Parent.FullName }
    return [ordered]@{ ok = $true; ruta = $di.FullName; padre = $padre; carpetas = $carpetas.ToArray(); archivos = $archivos.ToArray() }
}

# ---------------------------------------------------------------------------
# v1.3.0 · Archivado bimestral con ZIP (en un hilo aparte: el sistema no se detiene).
# Carpeta: <raíz>\ARCHIVO_BIMESTRAL\<año>\ARCHIVO_BIMESTRE N (MES 1 - MES 2) y su .zip
# al lado. Copia BASE_DATOS completa (inventarios, paradores, proveedores, papelería,
# ENTRADAS…), LISTA_CATALOGO y los archivos de salidas/entradas del bimestre que el
# sistema indica en EXTRACTOS_BIMESTRE\lista_archivos.json.
# ---------------------------------------------------------------------------
$SCRIPT_ARCHIVO = {
    param([string]$raiz, [int]$anio, [int]$bim, [string]$prefijoTmp)
    $meses = @('ENERO','FEBRERO','MARZO','ABRIL','MAYO','JUNIO','JULIO','AGOSTO','SEPTIEMBRE','OCTUBRE','NOVIEMBRE','DICIEMBRE')
    $m1 = ($bim - 1) * 2
    $nombre = 'ARCHIVO_BIMESTRE ' + $bim + ' (' + $meses[$m1] + ' - ' + $meses[$m1 + 1] + ')'
    $base = [System.IO.Path]::Combine($raiz, 'ARCHIVO_BIMESTRAL', [string]$anio)
    $dest = [System.IO.Path]::Combine($base, $nombre)
    $zip = $dest + '.zip'
    $res = [ordered]@{ ok = $true; carpeta = $nombre; ruta = $dest; zip = $zip; copiados = 0; errores = New-Object System.Collections.Generic.List[string]; faltantes = 0 }
    [void][System.IO.Directory]::CreateDirectory($dest)

    $copiar = {
        param([string]$origen, [string]$destino)
        try {
            [void][System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($destino))
            # Se lee compartido para no bloquear al sistema ni a Google Drive mientras se copia.
            $in = New-Object System.IO.FileStream($origen, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, ([System.IO.FileShare]::ReadWrite -bor [System.IO.FileShare]::Delete))
            try {
                $out = New-Object System.IO.FileStream($destino, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
                try { $in.CopyTo($out) } finally { $out.Dispose() }
            } finally { $in.Dispose() }
            try { [System.IO.File]::SetLastWriteTimeUtc($destino, [System.IO.File]::GetLastWriteTimeUtc($origen)) } catch { }
            $res.copiados++
        } catch {
            if ($res.errores.Count -lt 50) { $res.errores.Add($origen + ': ' + $_.Exception.Message) }
        }
    }
    $copiarCarpeta = {
        param([string]$origen, [string]$destino)
        if (-not [System.IO.Directory]::Exists($origen)) { [void][System.IO.Directory]::CreateDirectory($destino); return }
        try {
            foreach ($f in [System.IO.Directory]::EnumerateFiles($origen, '*', [System.IO.SearchOption]::AllDirectories)) {
                $n = [System.IO.Path]::GetFileName($f)
                if ($n.StartsWith($prefijoTmp) -or $n.StartsWith('~$') -or $n -eq 'desktop.ini') { continue }
                $rel = $f.Substring($origen.Length).TrimStart('\')
                & $copiar $f ([System.IO.Path]::Combine($destino, $rel))
            }
        } catch {
            if ($res.errores.Count -lt 50) { $res.errores.Add($origen + ': ' + $_.Exception.Message) }
        }
    }

    # 1) Base de datos completa y catálogo
    & $copiarCarpeta ([System.IO.Path]::Combine($raiz, 'BASE_DATOS')) ([System.IO.Path]::Combine($dest, 'BASE_DATOS'))
    & $copiarCarpeta ([System.IO.Path]::Combine($raiz, 'LISTA_CATALOGO')) ([System.IO.Path]::Combine($dest, 'LISTA_CATALOGO'))

    # 2) Archivos del bimestre indicados por el sistema (salidas digitales, manuales y entradas)
    $lista = [System.IO.Path]::Combine($dest, 'EXTRACTOS_BIMESTRE', 'lista_archivos.json')
    foreach ($c in @('SALIDA_DIGITAL', 'SALIDA_MANUAL', 'ENTRADAS_ALMACEN')) { [void][System.IO.Directory]::CreateDirectory([System.IO.Path]::Combine($dest, $c)) }
    if ([System.IO.File]::Exists($lista)) {
        $texto = [System.IO.File]::ReadAllText($lista, (New-Object System.Text.UTF8Encoding($false)))
        foreach ($m in [regex]::Matches($texto, '"((?:SALIDA_DIGITAL|SALIDA_MANUAL|ENTRADAS_ALMACEN)/(?:[^"\\]|\\.)*)"')) {
            $rel = [regex]::Unescape($m.Groups[1].Value)
            if ($rel.Contains('..')) { continue }
            $rel = $rel.Replace('/', '\')
            $origen = [System.IO.Path]::Combine($raiz, $rel)
            if ([System.IO.File]::Exists($origen)) { & $copiar $origen ([System.IO.Path]::Combine($dest, $rel)) } else { $res.faltantes++ }
        }
    }

    # 3) Resumen legible
    $leeme = @(
        $nombre + ' · ' + $anio,
        ('Archivado: ' + (Get-Date).ToString('dd/MM/yyyy HH:mm') + ' en ' + $env:COMPUTERNAME),
        ('Archivos copiados: ' + $res.copiados + ' · no encontrados: ' + $res.faltantes + ' · con error: ' + $res.errores.Count),
        '',
        'BASE_DATOS: copia completa al momento de archivar (catálogo, historial, inventarios, aguas, paradores, proveedores, papelería Marly DAF, ENTRADAS, usuarios, actividad).',
        'EXTRACTOS_BIMESTRE: salidas y entradas registradas dentro del bimestre.',
        'SALIDA_DIGITAL / SALIDA_MANUAL / ENTRADAS_ALMACEN: documentos del bimestre.'
    )
    [System.IO.File]::WriteAllLines([System.IO.Path]::Combine($dest, 'LEEME_ARCHIVO.txt'), $leeme, (New-Object System.Text.UTF8Encoding($true)))

    # 4) ZIP en la misma ubicación
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $tmpZip = $zip + '.tmp'
    if ([System.IO.File]::Exists($tmpZip)) { [System.IO.File]::Delete($tmpZip) }
    [System.IO.Compression.ZipFile]::CreateFromDirectory($dest, $tmpZip, [System.IO.Compression.CompressionLevel]::Optimal, $true)
    if ([System.IO.File]::Exists($zip)) { [System.IO.File]::Delete($zip) }
    [System.IO.File]::Move($tmpZip, $zip)
    $res.zipBytes = (New-Object System.IO.FileInfo($zip)).Length
    $res.errores = $res.errores.ToArray()
    return $res
}

function Start-ArchivoBimestral([int]$anio, [int]$bim) {
    if (-not $ALM.raiz) { return [ordered]@{ ok = $false; mensaje = 'No hay carpeta del sistema.' } }
    if ($bim -lt 1 -or $bim -gt 6 -or $anio -lt 2020 -or $anio -gt 2100) { return [ordered]@{ ok = $false; mensaje = 'Bimestre o año no válido.' } }
    $a = $ALM.archivo
    if ($a -and $a.ps -and $a.ps.InvocationStateInfo.State -eq 'Running') { return [ordered]@{ ok = $false; enCurso = $true; mensaje = 'Ya hay un archivado en curso.' } }
    if ($a -and $a.ps) { try { $a.ps.Dispose() } catch { } }
    $ps = [System.Management.Automation.PowerShell]::Create()
    [void]$ps.AddScript($SCRIPT_ARCHIVO.ToString()).AddArgument([string]$ALM.raiz).AddArgument($anio).AddArgument($bim).AddArgument($PREFIJO_TMP)
    $h = $ps.BeginInvoke()
    $ALM.archivo = @{ ps = $ps; handle = $h; anio = $anio; bim = $bim; inicio = (Get-Date); resultado = $null }
    Write-Log ('Archivado bimestral iniciado: bimestre ' + $bim + ' de ' + $anio)
    return [ordered]@{ ok = $true; iniciado = $true; anio = $anio; bimestre = $bim }
}

function Get-EstadoArchivo {
    $a = $ALM.archivo
    if (-not $a -or -not $a.ps) { return [ordered]@{ ok = $true; estado = 'sin' } }
    $st = [string]$a.ps.InvocationStateInfo.State
    $r = [ordered]@{ ok = $true; estado = $st; anio = $a.anio; bimestre = $a.bim; segundos = [int]((Get-Date) - $a.inicio).TotalSeconds }
    if ($st -eq 'Completed' -or $st -eq 'Failed' -or $st -eq 'Stopped') {
        if ($null -eq $a.resultado) {
            try {
                $salida = $a.ps.EndInvoke($a.handle)
                $obj = $null
                foreach ($o in $salida) { if ($null -ne $o) { $obj = $o.BaseObject } }
                $errs = @($a.ps.Streams.Error | ForEach-Object { $_.ToString() })
                if ($null -eq $obj) { $obj = [ordered]@{ ok = $false; mensaje = ('El archivado terminó sin resultado. ' + [string]::Join(' | ', $errs)) } }
                $a.resultado = $obj
            } catch {
                $a.resultado = [ordered]@{ ok = $false; mensaje = $_.Exception.Message }
            }
            Write-Log ('Archivado bimestral terminado: ' + $st)
        }
        $r.resultado = $a.resultado
    }
    return $r
}

function Invoke-Api($req) {
    $stream = $req.stream
    $accion = $req.ruta.Substring(7).Trim('/')   # quita "/__api/"
    if ([string]$req.cabeceras['x-almacen'] -ne '1') { Send-ErrorJson $stream 403 'SecurityError' 'Solicitud no autorizada.'; return }

    switch ($accion) {
        'estado' { Send-Json $stream 200 (Get-Estado $false); return }
        'redetectar' {
            if ($ALM.raiz -and -not (Test-Raiz $ALM.raiz)) { $ALM.raiz = $null }
            Send-Json $stream 200 (Get-Estado $true); return
        }
        'ocr' {
            if ($req.metodo -ne 'POST') { Send-ErrorJson $stream 405 'NotAllowedError' 'Usa POST.'; return }
            if ($req.cuerpo.Length -lt 8) { Send-ErrorJson $stream 400 'TypeError' 'No se recibió ninguna imagen.'; return }
            Send-Json $stream 200 (Invoke-Ocr $req.cuerpo ([string]$req.params['idioma']))
            return
        }
        'ocr-idiomas' { Send-Json $stream 200 (Get-IdiomasOcr); return }
        'explorar-lugares' { Send-Json $stream 200 (Get-LugaresExplorador); return }
        'archivar-bimestre' {
            $an = 0; $bi = 0
            [void][int]::TryParse([string]$req.params['anio'], [ref]$an); [void][int]::TryParse([string]$req.params['bimestre'], [ref]$bi)
            Send-Json $stream 200 (Start-ArchivoBimestral $an $bi); return
        }
        'archivar-estado' { Send-Json $stream 200 (Get-EstadoArchivo); return }
        'explorar' {
            $res = Get-ListadoExplorador ([string]$req.params['ruta'])
            if ($res.ok) { Send-Json $stream 200 $res } else { Send-Json $stream 404 $res }
            return
        }
        'leer-pdf' {
            $r = [string]$req.params['ruta']
            if (-not $r -or -not [System.IO.Path]::IsPathRooted($r) -or -not $r.EndsWith('.pdf', [System.StringComparison]::OrdinalIgnoreCase)) { Send-ErrorJson $stream 400 'TypeError' 'Solo se pueden abrir archivos PDF.'; return }
            if (-not [System.IO.File]::Exists($r)) { Send-ErrorJson $stream 404 'NotFoundError' 'El PDF no existe o no está disponible.'; return }
            if ((New-Object System.IO.FileInfo($r)).Length -gt 104857600) { Send-ErrorJson $stream 413 'QuotaExceededError' 'El PDF pesa más de 100 MB.'; return }
            Send-Archivo $stream $r $false
            return
        }
        'guardar-pdf' {
            # v1.4.0 · Editor de PDF: reemplaza el PDF abierto (modo=reemplazar) o guarda una copia junto a él (modo=copia).
            if ($req.metodo -ne 'POST') { Send-ErrorJson $stream 405 'NotAllowedError' 'Usa POST.'; return }
            $r = [string]$req.params['ruta']
            if (-not $r -or -not [System.IO.Path]::IsPathRooted($r) -or -not $r.EndsWith('.pdf', [System.StringComparison]::OrdinalIgnoreCase)) { Send-ErrorJson $stream 400 'TypeError' 'Solo se pueden guardar archivos PDF.'; return }
            $datos = [byte[]]$req.cuerpo
            if ($datos.Length -lt 8 -or [System.Text.Encoding]::ASCII.GetString($datos, 0, 5) -ne '%PDF-') { Send-ErrorJson $stream 400 'TypeError' 'El contenido recibido no es un PDF.'; return }
            $dir = [System.IO.Path]::GetDirectoryName($r)
            if (-not [System.IO.Directory]::Exists($dir)) { Send-ErrorJson $stream 404 'NotFoundError' 'La carpeta del PDF ya no existe.'; return }
            $destino = $r
            if ([string]$req.params['modo'] -eq 'copia') {
                $base = [System.IO.Path]::GetFileNameWithoutExtension($r)
                $n = 1
                do {
                    $sufijo = ' (editado)'
                    if ($n -gt 1) { $sufijo = ' (editado ' + $n + ')' }
                    $destino = [System.IO.Path]::Combine($dir, $base + $sufijo + '.pdf')
                    $n++
                } while ([System.IO.File]::Exists($destino) -and $n -lt 500)
            } elseif (-not [System.IO.File]::Exists($r)) {
                Send-ErrorJson $stream 404 'NotFoundError' 'El PDF original ya no existe; usa "Guardar copia".'; return
            }
            try { Write-ArchivoSeguro $destino $datos }
            catch [System.UnauthorizedAccessException] { Send-ErrorJson $stream 403 'NotAllowedError' 'No hay permiso para escribir en esa carpeta (o el PDF está abierto en otro programa).'; return }
            catch { Send-ErrorJson $stream 500 'NotReadableError' ('No se pudo guardar el PDF: ' + $_.Exception.Message); return }
            Send-Json $stream 200 ([ordered]@{ ok = $true; ruta = $destino; nombre = [System.IO.Path]::GetFileName($destino) })
            return
        }
        'fijar-raiz' {
            $r = [string]$req.params['ruta']
            if (Test-Raiz $r) { Set-Raiz $r; Send-Json $stream 200 (Get-Estado $true) }
            else { Send-ErrorJson $stream 404 'NotFoundError' ('En esa ruta no está el sistema (faltan llave_sistema.dat, BASE_DATOS o ' + $ALM.config.archivoHtml + ').') }
            return
        }
    }

    Update-Raiz $false
    if (-not $ALM.raiz) { Send-ErrorJson $stream 503 'NotReadableError' ('La carpeta raíz no está disponible. ' + $ALM.ultimoError); return }
    $full = $null
    try { $full = Resolve-Ruta ([string]$req.params['ruta']) }
    catch { Send-ErrorJson $stream 400 'TypeError' $_.Exception.Message; return }

    switch ($accion) {
        'info' {
            if ([System.IO.Directory]::Exists($full)) {
                $di = New-Object System.IO.DirectoryInfo($full)
                Send-Json $stream 200 ([ordered]@{ ok = $true; existe = $true; tipo = 'directory'; nombre = $di.Name; mod = (Get-UnixMs $di.LastWriteTimeUtc) })
            } elseif ([System.IO.File]::Exists($full)) {
                $fi = New-Object System.IO.FileInfo($full)
                Send-Json $stream 200 ([ordered]@{ ok = $true; existe = $true; tipo = 'file'; nombre = $fi.Name; tam = $fi.Length; mod = (Get-UnixMs $fi.LastWriteTimeUtc) })
            } else {
                Send-Json $stream 200 ([ordered]@{ ok = $true; existe = $false })
            }
            return
        }
        'listar' {
            if (-not [System.IO.Directory]::Exists($full)) { Send-ErrorJson $stream 404 'NotFoundError' 'La carpeta no existe.'; return }
            $entradas = New-Object System.Collections.Generic.List[object]
            $di = New-Object System.IO.DirectoryInfo($full)
            foreach ($d in $di.GetDirectories()) {
                if ($d.Name.StartsWith($PREFIJO_TMP)) { continue }
                $entradas.Add([ordered]@{ nombre = $d.Name; tipo = 'directory' })
            }
            foreach ($f in $di.GetFiles()) {
                if ($f.Name.StartsWith($PREFIJO_TMP)) { continue }
                $entradas.Add([ordered]@{ nombre = $f.Name; tipo = 'file'; tam = $f.Length; mod = (Get-UnixMs $f.LastWriteTimeUtc) })
            }
            Send-Json $stream 200 ([ordered]@{ ok = $true; entradas = $entradas.ToArray() })
            return
        }
        'leer' {
            if (-not [System.IO.File]::Exists($full)) { Send-ErrorJson $stream 404 'NotFoundError' 'El archivo no existe.'; return }
            Send-Archivo $stream $full $false
            return
        }
        'escribir' {
            if ($req.metodo -ne 'POST') { Send-ErrorJson $stream 405 'NotAllowedError' 'Usa POST.'; return }
            if ([System.IO.Directory]::Exists($full)) { Send-ErrorJson $stream 409 'TypeMismatchError' 'Ya existe una carpeta con ese nombre.'; return }
            $padre = [System.IO.Path]::GetDirectoryName($full)
            if (-not [System.IO.Directory]::Exists($padre)) { Send-ErrorJson $stream 404 'NotFoundError' 'La carpeta de destino no existe.'; return }
            if ($req.params['soloSiNoExiste'] -eq '1' -and [System.IO.File]::Exists($full)) { Send-Json $stream 200 ([ordered]@{ ok = $true; creado = $false }); return }
            Write-ArchivoSeguro $full $req.cuerpo
            Send-Json $stream 200 ([ordered]@{ ok = $true; bytes = $req.cuerpo.Length; conflictos = (Get-Conflictos) })
            return
        }
        'crear-carpeta' {
            if ($req.metodo -ne 'POST') { Send-ErrorJson $stream 405 'NotAllowedError' 'Usa POST.'; return }
            if ([System.IO.File]::Exists($full)) { Send-ErrorJson $stream 409 'TypeMismatchError' 'Ya existe un archivo con ese nombre.'; return }
            [void][System.IO.Directory]::CreateDirectory($full)
            Send-Json $stream 200 ([ordered]@{ ok = $true })
            return
        }
        'borrar' {
            if ($req.metodo -ne 'POST') { Send-ErrorJson $stream 405 'NotAllowedError' 'Usa POST.'; return }
            if ($full -eq $ALM.raiz) { Send-ErrorJson $stream 400 'InvalidModificationError' 'No se puede borrar la carpeta raíz.'; return }
            if ([System.IO.File]::Exists($full)) { [System.IO.File]::Delete($full) }
            elseif ([System.IO.Directory]::Exists($full)) {
                $recursivo = ($req.params['recursivo'] -eq '1')
                if (-not $recursivo -and ([System.IO.Directory]::GetFileSystemEntries($full).Length -gt 0)) { Send-ErrorJson $stream 409 'InvalidModificationError' 'La carpeta no está vacía.'; return }
                [System.IO.Directory]::Delete($full, $recursivo)
            } else { Send-ErrorJson $stream 404 'NotFoundError' 'No existe.'; return }
            Send-Json $stream 200 ([ordered]@{ ok = $true })
            return
        }
        default { Send-ErrorJson $stream 404 'NotFoundError' ('Acción desconocida: ' + $accion); return }
    }
}

# Escritura segura: se escribe un temporal en la misma carpeta y se reemplaza el archivo.
# Así nunca queda un JSON a medias si se corta la luz o Drive sincroniza en ese momento.
function Write-ArchivoSeguro([string]$full, [byte[]]$datos) {
    $dir = [System.IO.Path]::GetDirectoryName($full)
    $tmp = [System.IO.Path]::Combine($dir, $PREFIJO_TMP + [guid]::NewGuid().ToString('N') + '.tmp')
    $intento = 0
    try {
        [System.IO.File]::WriteAllBytes($tmp, $datos)
        while ($true) {
            try {
                if ([System.IO.File]::Exists($full)) {
                    try { [System.IO.File]::Replace($tmp, $full, [NullString]::Value) }
                    catch { [System.IO.File]::Copy($tmp, $full, $true) }
                } else {
                    [System.IO.File]::Move($tmp, $full)
                }
                break
            } catch {
                $intento++
                if ($intento -ge 6) { throw }
                Start-Sleep -Milliseconds (150 * $intento)
            }
        }
    } finally {
        try { if ([System.IO.File]::Exists($tmp)) { [System.IO.File]::Delete($tmp) } } catch { }
    }
}

# ---------------------------------------------------------------------------------------
# OCR con el reconocimiento de texto que ya trae Windows 10/11 (Windows.Media.Ocr).
# El navegador manda la imagen de cada página del PDF; aquí solo se reconoce el texto.
# Nada se guarda: la imagen temporal se borra en cuanto termina.
# ---------------------------------------------------------------------------------------
function Initialize-Ocr {
    if ($ALM.ocrListo) { return }
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
    $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Foundation.IAsyncOperation`1, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Storage.Streams.RandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
    $null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
    $ALM.ocrAsTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    } | Select-Object -First 1
    if (-not $ALM.ocrAsTask) { throw 'Este Windows no permite usar el OCR integrado desde PowerShell.' }
    $ALM.ocrListo = $true
}

function Wait-WinRT($operacion, [Type]$tipo) {
    $tarea = $ALM.ocrAsTask.MakeGenericMethod($tipo).Invoke($null, @($operacion))
    if (-not $tarea.Wait(60000)) { throw 'El OCR tardó demasiado.' }
    return $tarea.Result
}

function Get-MotorOcr([string]$idioma) {
    if ($ALM.ocrMotor) { return $ALM.ocrMotor }
    $motor = $null
    foreach ($tag in @($idioma, 'es-MX', 'es-ES', 'es-US', 'es')) {
        if (-not $tag -or $motor) { continue }
        try {
            $lang = [Windows.Globalization.Language]::new($tag)
            if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($lang)) { $motor = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang) }
        } catch { }
    }
    if (-not $motor) {
        foreach ($lang in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
            if (-not $motor -and $lang.LanguageTag -like 'es*') { $motor = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang) }
        }
    }
    if (-not $motor) { $motor = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
    $ALM.ocrMotor = $motor
    return $motor
}

function Get-IdiomasOcr {
    Initialize-Ocr
    $lista = New-Object System.Collections.Generic.List[string]
    foreach ($lang in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) { $lista.Add([string]$lang.LanguageTag) }
    $motor = Get-MotorOcr ''
    $tag = $null
    if ($motor) { $tag = [string]$motor.RecognizerLanguage.LanguageTag }
    return [ordered]@{ ok = $true; idiomas = $lista.ToArray(); motor = $tag; espanol = [bool]($tag -like 'es*') }
}

function Invoke-Ocr([byte[]]$imagen, [string]$idioma) {
    Initialize-Ocr
    $motor = Get-MotorOcr $idioma
    if (-not $motor) { throw 'Windows no tiene instalado ningún idioma de reconocimiento de texto (OCR). Agrega "Español" en Configuración > Hora e idioma > Idioma.' }
    $tmp = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), 'almacen_ocr_' + [guid]::NewGuid().ToString('N') + '.png')
    [System.IO.File]::WriteAllBytes($tmp, $imagen)
    $flujo = $null
    try {
        $archivo = Wait-WinRT ([Windows.Storage.StorageFile]::GetFileFromPathAsync($tmp)) ([Windows.Storage.StorageFile])
        $flujo = Wait-WinRT ($archivo.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
        $decoder = Wait-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($flujo)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap = Wait-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $resultado = Wait-WinRT ($motor.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
        $palabras = New-Object System.Collections.Generic.List[object]
        $n = 0
        foreach ($linea in $resultado.Lines) {
            $n++
            foreach ($w in $linea.Words) {
                $r = $w.BoundingRect
                $palabras.Add([ordered]@{ t = [string]$w.Text; x = [Math]::Round([double]$r.X, 1); y = [Math]::Round([double]$r.Y, 1); w = [Math]::Round([double]$r.Width, 1); h = [Math]::Round([double]$r.Height, 1); l = $n })
            }
        }
        return [ordered]@{ ok = $true; idioma = [string]$motor.RecognizerLanguage.LanguageTag; ancho = [int]$bitmap.PixelWidth; alto = [int]$bitmap.PixelHeight; palabras = $palabras.ToArray() }
    } finally {
        try { if ($flujo) { $flujo.Dispose() } } catch { }
        try { if ([System.IO.File]::Exists($tmp)) { [System.IO.File]::Delete($tmp) } } catch { }
    }
}

$PAGINA_ESPERA = @'
<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sistema Almacén · Conectando</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#e2e8f0;font:14px/1.5 "Segoe UI",system-ui,sans-serif}
.card{width:min(560px,92vw);background:#fff;color:#0f172a;border-radius:18px;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,.4)}
.top{background:#0f172a;color:#fff;padding:20px 24px}.top small{color:#6ee7b7;letter-spacing:.2em;text-transform:uppercase;font-weight:700;font-size:10px}.top h1{margin:4px 0 0;font-size:20px}
.body{padding:22px 24px}.spin{width:34px;height:34px;border:4px solid #cbd5e1;border-top-color:#059669;border-radius:50%;animation:g 1s linear infinite;flex:none}@keyframes g{to{transform:rotate(360deg)}}
.row{display:flex;gap:14px;align-items:center}.msg{font-weight:700}.det{color:#475569;font-size:12px;margin-top:4px}
ul{margin:14px 0 0;padding-left:18px;color:#334155;font-size:12px}button{border:0;border-radius:10px;padding:9px 14px;font-weight:700;cursor:pointer}
.b1{background:#047857;color:#fff}.b2{background:#e2e8f0;color:#0f172a}input{width:100%;border:1px solid #cbd5e1;border-radius:10px;padding:9px 10px;font:inherit}
.manual{margin-top:16px;border-top:1px solid #e2e8f0;padding-top:14px}.err{color:#be123c;font-size:12px;margin-top:6px;min-height:1em}
</style></head><body><div class="card"><div class="top"><small>Almacén Central Cultur</small><h1>Sistema de Almacén</h1></div>
<div class="body"><div class="row"><div class="spin" id="sp"></div><div><div class="msg" id="msg">Esperando Google Drive…</div><div class="det" id="det">Buscando la carpeta del sistema en G:\Mi unidad</div></div></div>
<ul><li>Verifica que Google Drive esté abierto (icono junto al reloj) y que la unidad <b>G:</b> aparezca en el Explorador.</li><li>Justo después de encender la computadora, Drive puede tardar uno o dos minutos. Esta ventana sigue intentando sola.</li></ul>
<div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap"><button class="b1" id="re">Reintentar ahora</button><button class="b2" id="mo">Indicar la carpeta manualmente</button></div>
<div class="manual" id="man" style="display:none"><label style="font-size:12px;font-weight:700">Ruta completa de la carpeta del sistema<input id="ruta" placeholder="G:\Mi unidad\Sistema_Almacen"></label><div style="margin-top:8px"><button class="b1" id="usar">Usar esta carpeta</button></div><div class="err" id="err"></div></div>
</div></div>
<script>
var H={'X-Almacen':'1'};
function ir(e){location.replace('/'+encodeURIComponent(e.archivoHtml||'Sistema_Almacen_Offline.html')+'?t='+Date.now());}
function pinta(e){if(!e)return;if(e.ok){document.getElementById('msg').textContent='Carpeta encontrada. Abriendo el sistema…';ir(e);return;}
document.getElementById('msg').textContent=e.drive===false?'Google Drive no está en ejecución':'Esperando Google Drive…';
document.getElementById('det').textContent=(e.mensaje||'Buscando la carpeta del sistema…')+' · Intento '+(e.intentos||0);}
function revisa(f){return fetch('/__api/'+(f?'redetectar':'estado'),{headers:H,cache:'no-store'}).then(function(r){return r.json()}).then(pinta).catch(function(){document.getElementById('det').textContent='El lanzador no responde. Ciérralo y vuelve a abrir el acceso directo.';});}
document.getElementById('re').onclick=function(){revisa(true)};
document.getElementById('mo').onclick=function(){var m=document.getElementById('man');m.style.display=m.style.display==='none'?'block':'none'};
document.getElementById('usar').onclick=function(){var r=document.getElementById('ruta').value.trim();if(!r)return;
fetch('/__api/fijar-raiz?ruta='+encodeURIComponent(r),{method:'POST',headers:H}).then(function(x){return x.json()}).then(function(e){if(e.ok===false&&e.mensaje){document.getElementById('err').textContent=e.mensaje;return;}pinta(e);}).catch(function(e){document.getElementById('err').textContent=String(e)});};
revisa(false);setInterval(function(){revisa(false)},2500);
</script></body></html>
'@

function Invoke-Estatico($req) {
    $stream = $req.stream
    $soloCabecera = ($req.metodo -eq 'HEAD')
    if ($req.metodo -ne 'GET' -and $req.metodo -ne 'HEAD') { Send-ErrorJson $stream 405 'NotAllowedError' 'Método no permitido.'; return }
    Update-Raiz $false
    $ruta = $req.ruta
    if (-not $ALM.raiz) {
        Send-Bytes $stream 503 'text/html; charset=utf-8' ($UTF8.GetBytes($PAGINA_ESPERA)) $null $soloCabecera
        return
    }
    if ($ruta -eq '/' -or $ruta -eq '') {
        $destino = '/' + [System.Uri]::EscapeDataString([string]$ALM.config.archivoHtml)
        Send-Bytes $stream 302 'text/plain; charset=utf-8' ($UTF8.GetBytes('Redirigiendo')) @{ 'Location' = $destino } $soloCabecera
        return
    }
    if ($ruta -eq '/__espera') { Send-Bytes $stream 200 'text/html; charset=utf-8' ($UTF8.GetBytes($PAGINA_ESPERA)) $null $soloCabecera; return }
    $full = $null
    try { $full = Resolve-Ruta $ruta } catch { Send-Bytes $stream 400 'text/plain; charset=utf-8' ($UTF8.GetBytes('Ruta no válida')) $null $soloCabecera; return }
    if ([System.IO.File]::Exists($full)) { Send-Archivo $stream $full $soloCabecera; return }
    if ([System.IO.Directory]::Exists($full)) {
        $indice = [System.IO.Path]::Combine($full, 'index.html')
        if ([System.IO.File]::Exists($indice)) { Send-Archivo $stream $indice $soloCabecera; return }
    }
    Send-Bytes $stream 404 'text/plain; charset=utf-8' ($UTF8.GetBytes('No encontrado: ' + $ruta)) $null $soloCabecera
}

function Invoke-Cliente($cliente) {
    try {
        $cliente.ReceiveTimeout = 15000
        $cliente.SendTimeout = 120000
        $req = Read-Request $cliente
        if ($null -eq $req) { return }
        if (-not (Test-OrigenPermitido $req)) { Send-ErrorJson $req.stream 403 'SecurityError' 'Origen no permitido.'; return }
        if ($req.metodo -eq 'OPTIONS') { Send-ErrorJson $req.stream 403 'SecurityError' 'No permitido.'; return }
        if ($req.ruta.StartsWith('/__api/')) {
            try { Invoke-Api $req }
            catch {
                $m = $_.Exception.Message
                Write-Log ('API ' + $req.ruta + ' ' + [string]$req.params['ruta'] + ': ' + $m)
                try { Send-ErrorJson $req.stream 500 'NotReadableError' $m } catch { }
            }
        } else {
            Invoke-Estatico $req
        }
    } catch {
        Write-Log ('Conexión: ' + $_.Exception.Message)
    } finally {
        try { $cliente.Close() } catch { }
    }
}

# ---------------------------------------------------------------------------------------
# Navegador en modo aplicación
# ---------------------------------------------------------------------------------------
function Open-Ventana([string]$url) {
    $pf86 = [string]${env:ProgramFiles(x86)}; $pf = [string]$env:ProgramFiles; $lad = [string]$env:LOCALAPPDATA
    $edge = @()
    $chrome = @()
    foreach ($base in @($pf86, $pf, $lad)) {
        if ($base) {
            $edge += [System.IO.Path]::Combine($base, 'Microsoft\Edge\Application\msedge.exe')
            $chrome += [System.IO.Path]::Combine($base, 'Google\Chrome\Application\chrome.exe')
        }
    }
    $orden = $edge + $chrome
    if ([string]$ALM.config.navegador -eq 'chrome') { $orden = $chrome + $edge }
    foreach ($exe in $orden) {
        if ($exe -and (Test-Path -LiteralPath $exe)) {
            try { Start-Process -FilePath $exe -ArgumentList @("--app=$url", '--new-window') | Out-Null; return } catch { }
        }
    }
    Start-Process $url | Out-Null
}

function Test-ServidorPropio([int]$puerto) {
    try {
        $wr = [System.Net.HttpWebRequest]::Create('http://127.0.0.1:' + $puerto + '/__api/estado')
        $wr.Timeout = 2000
        $wr.Headers.Add('X-Almacen', '1')
        $wr.Proxy = $null
        $resp = $wr.GetResponse()
        $lector = New-Object System.IO.StreamReader($resp.GetResponseStream())
        $texto = $lector.ReadToEnd(); $resp.Close()
        return ($texto -match '"lanzador":"SistemaAlmacen"')
    } catch { return $false }
}

# ---------------------------------------------------------------------------------------
# Inicio
# ---------------------------------------------------------------------------------------
Get-Config
$modo = [string]$env:ALMACEN_MODO
if (-not $modo) { $modo = 'ventana' }
Write-Log ('Inicio del lanzador ' + $ALM.version + ' (modo ' + $modo + ', equipo ' + $env:COMPUTERNAME + ')')

$mutex = New-Object System.Threading.Mutex($false, 'Local\SistemaAlmacenLanzador')
$propio = $false
try { $propio = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $propio = $true }

if (-not $propio) {
    # Ya hay un lanzador en marcha: solo se abre la ventana.
    for ($i = 0; $i -lt 20; $i++) {
        foreach ($p in @($ALM.puerto..($ALM.puerto + 9))) {
            if (Test-ServidorPropio $p) { if ($modo -ne 'inicio') { Open-Ventana ('http://127.0.0.1:' + $p + '/') }; exit 0 }
        }
        Start-Sleep -Milliseconds 500
    }
    Write-Log 'Otro lanzador tiene el control pero no responde.'
    exit 1
}

$listener = $null
foreach ($p in @($ALM.puerto..($ALM.puerto + 9))) {
    try {
        $l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
        $l.Start(64)
        $listener = $l; $ALM.puerto = $p
        break
    } catch {
        if (Test-ServidorPropio $p) { if ($modo -ne 'inicio') { Open-Ventana ('http://127.0.0.1:' + $p + '/') }; exit 0 }
    }
}
if (-not $listener) {
    Write-Log 'No se pudo abrir ningún puerto local.'
    try { Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('No se pudo iniciar el Sistema Almacén: los puertos locales están ocupados.', 'Sistema Almacén') | Out-Null } catch { }
    exit 1
}
Write-Log ('Servidor en http://127.0.0.1:' + $ALM.puerto + '/')

Update-Raiz $true
if ($modo -ne 'inicio') { Open-Ventana ('http://127.0.0.1:' + $ALM.puerto + '/') }

$pendientes = New-Object System.Collections.ArrayList
try {
    while ($true) {
        $hubo = $false
        while ($listener.Pending()) {
            $c = $listener.AcceptTcpClient()
            $c.NoDelay = $true
            [void]$pendientes.Add(@{ c = $c; t = [DateTime]::UtcNow })
            $hubo = $true
        }
        for ($i = $pendientes.Count - 1; $i -ge 0; $i--) {
            $item = $pendientes[$i]
            $c = $item.c
            $disponible = 0
            $cerrado = $false
            try {
                $disponible = $c.Available
                if ($disponible -eq 0 -and $c.Client.Poll(0, [System.Net.Sockets.SelectMode]::SelectRead)) { $cerrado = $true }
            } catch { $cerrado = $true }
            if ($disponible -gt 0) {
                $pendientes.RemoveAt($i)
                Invoke-Cliente $c
                $hubo = $true
            } elseif ($cerrado -or ([DateTime]::UtcNow - $item.t).TotalSeconds -gt 20) {
                $pendientes.RemoveAt($i)
                try { $c.Close() } catch { }
            }
        }
        if (-not $ALM.raiz) { Update-Raiz $false }
        if (-not $hubo) { Start-Sleep -Milliseconds 10 }
    }
} finally {
    try { $listener.Stop() } catch { }
    try { $mutex.ReleaseMutex() } catch { }
    Write-Log 'Lanzador detenido.'
}
