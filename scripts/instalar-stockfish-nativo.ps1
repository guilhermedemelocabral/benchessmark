param(
  [ValidateSet('auto','avx512icl','vnni512','avx512','avxvnni','bmi2','avx2','sse41-popcnt','x86-64')]
  [string]$Arquitetura = 'auto'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Raiz = Split-Path -Parent $PSScriptRoot
$Destino = Join-Path $Raiz '.dados-locais\motores'
$Temporario = Join-Path ([IO.Path]::GetTempPath()) ('xeque-regio-stockfish-' + [Guid]::NewGuid().ToString('N'))
$Zip = Join-Path $Temporario 'stockfish.zip'
$Extraido = Join-Path $Temporario 'extraido'

function Testar-Executavel([string]$Caminho) {
  try {
    $Saida = @('uci','isready','quit') | & $Caminho 2>&1 | Out-String
    return ($LASTEXITCODE -eq 0 -and $Saida -match 'Stockfish\s+[0-9]+' -and $Saida -match 'uciok' -and $Saida -match 'readyok')
  } catch {
    return $false
  }
}

function Obter-Ordem {
  if ($Arquitetura -ne 'auto') { return @($Arquitetura) }
  # Cada compilação é executada e validada pelo protocolo UCI. Assim, o instalador
  # escolhe a variante mais rápida realmente aceita pelo processador, sem adivinhar.
  return @('avx512icl','vnni512','avx512','avxvnni','bmi2','avx2','sse41-popcnt','x86-64')
}

$Nomes = @{
  'avx512icl' = 'AVX-512 ICL'
  'vnni512' = 'VNNI 512'
  'avx512' = 'AVX-512'
  'avxvnni' = 'AVX-VNNI'
  'bmi2' = 'BMI2'
  'avx2' = 'AVX2'
  'sse41-popcnt' = 'POPCNT'
  'x86-64' = '64 bits universal'
}
$Arquivos = @{
  'avx512icl' = 'stockfish-windows-x86-64-avx512icl.zip'
  'vnni512' = 'stockfish-windows-x86-64-vnni512.zip'
  'avx512' = 'stockfish-windows-x86-64-avx512.zip'
  'avxvnni' = 'stockfish-windows-x86-64-avxvnni.zip'
  'bmi2' = 'stockfish-windows-x86-64-bmi2.zip'
  'avx2' = 'stockfish-windows-x86-64-avx2.zip'
  'sse41-popcnt' = 'stockfish-windows-x86-64-sse41-popcnt.zip'
  'x86-64' = 'stockfish-windows-x86-64.zip'
}

New-Item -ItemType Directory -Force -Path $Temporario, $Extraido, $Destino | Out-Null
try {
  $Instalado = $false
  foreach ($Item in (Obter-Ordem)) {
    $Arquivo = $Arquivos[$Item]
    $Url = 'https://github.com/official-stockfish/Stockfish/releases/latest/download/' + $Arquivo
    Write-Host ('Baixando a versão oficial mais recente do Stockfish para ' + $Nomes[$Item] + '...') -ForegroundColor Cyan
    Remove-Item -Recurse -Force $Extraido -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Force -Path $Extraido | Out-Null
    try {
      Invoke-WebRequest -Uri $Url -OutFile $Zip -UseBasicParsing
      Expand-Archive -Path $Zip -DestinationPath $Extraido -Force
      $Executavel = Get-ChildItem -Path $Extraido -Recurse -File -Filter 'stockfish*.exe' | Select-Object -First 1
      if (-not $Executavel) { throw 'O pacote não continha o executável esperado.' }
      if (-not (Testar-Executavel $Executavel.FullName)) {
        Write-Host ('A compilação ' + $Nomes[$Item] + ' não é compatível com este processador. Tentando outra...') -ForegroundColor Yellow
        continue
      }
      $DestinoExe = Join-Path $Destino 'stockfish.exe'
      Copy-Item -Force $Executavel.FullName $DestinoExe
      Set-Content -Path (Join-Path $Destino 'origem.txt') -Encoding UTF8 -Value @(
        'Stockfish oficial'
        ('Arquitetura: ' + $Nomes[$Item])
        ('Fonte: ' + $Url)
        ('Instalado em: ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
      )
      $Instalado = $true
      Write-Host ('Stockfish nativo instalado com sucesso: ' + $Nomes[$Item] + '.') -ForegroundColor Green
      Write-Host 'Feche e abra novamente o Xeque Régio para usar o executável nativo.' -ForegroundColor Green
      break
    } catch {
      Write-Host ('Não foi possível usar ' + $Nomes[$Item] + ': ' + $_.Exception.Message) -ForegroundColor Yellow
    }
  }
  if (-not $Instalado) { throw 'Nenhuma compilação nativa compatível pôde ser instalada. A versão NNUE completa em WebAssembly continuará disponível.' }
} finally {
  Remove-Item -Recurse -Force $Temporario -ErrorAction SilentlyContinue
}
