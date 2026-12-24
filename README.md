# Otimizador RagnaIdle Desktop (`RagnaIdleOptimizer.exe`)

Aplicativo desktop Windows **100% local-first** (sem módulo de mercado, sem telemetria, sem servidores externos de terceiros e sem chaves de criador) para **RagnaIdle** (`https://www.ragnaidle.com.br/play`).

Combina shell nativo **C# (.NET Framework 4.8 + Microsoft WebView2)** gerando **`RagnaIdleOptimizer.exe`** com **`optimizer.user.js`** (`LEGACY_AUTO = false` por padrão, UI bilíngue **PT-BR / EN** com identidade visual própria do RagnaIdle).

---

## Regras de Domínio

- **Grupo ativo:** exatamente **4 heróis** (`partySize = 4`).
- **Roster / classes:** catálogo com **16 classes distintas do RagnaIdle** (suporta contas com menos heróis criados; classes ainda não criadas aparecem marcadas como indisponíveis para troca imediata).
- **Sem módulo de mercado.**
- **Zero leitura/exposição de credenciais:** nunca lê, exibe ou envia tokens de sessão do Supabase.

## Licença Offline e Ativação Remota Assinada (C# — `LicenseValidator.cs` + `RemoteLicenseClient.cs`)

- Validada exclusivamente no **lado C#** com chave pública RSA-2048 (`RS256`) embutida (idêntica a `ragnaidle-license-issuer/config/public-key.xml`).
- **Opção B (zero-clique):** ao detectar o `saveUuidHash` (SHA-256 de `<uuid>` em `idle-ragnarok-save-v3::<uuid>`, ignorando `::guest`) ou ao clicar em **"Revalidar"**, o cliente faz GET estático somente-leitura (timeout 5s, sem cookies, sem headers de rastreamento/auth) em:
  - `<baseUrl>/revoked.json` (assinado em `RS256` / `RAGNAIDLE-REV-V1`, com cache local anti-rollback em `revoked-cache.json`)
  - `<baseUrl>/<saveUuidHash>.json` (assinado em `RS256` / `RAGNAIDLE-LIC-V1`)
  - O `baseUrl` padrão aponta para `https://luis-henrique-marciniuk.github.io/ragnaidle-licenses-public` e pode ser sobrescrito por `license-source.txt` (HTTPS).
- Se válida e não revogada, salva atomicamente em `%USERPROFILE%\.ragnaidle-desktop\profiles\<conta>\license.json` e desbloqueia o painel ao vivo. Se offline, 404 ou falha de rede, cai silenciosamente para o `license.json` local (também validado contra revogação).
- Formato canônico assinado:
  ```text
  RAGNAIDLE-LIC-V1|<licenseId>|<issuedAt>|<expiresAt>|<saveUuidHash>|<deviceHash>|<tier>
  RAGNAIDLE-REV-V1|<updatedAt>|<saveUuidHash>:<licenseId>:<revokedAt>:<reason>|...
  ```
- Quando ausente, inválida, expirada, revogada ou vinculada a outro UUID/dispositivo: o **jogo permanece 100% aberto e jogável**, apenas o painel do otimizador fica bloqueado com banner PT-BR / EN e botões **"Copiar ID para ativação"** (somente `saveUuidHash`), **"Revalidar"**, **"Importar license.json"** e **"Pasta do perfil"**.

### Como gerar e emitir licenças (dono do projeto)

1. **Gerar seu par RSA-2048 (apenas uma vez, salvo fora do repositório):**
   ```powershell
   .\scripts\keygen-license.ps1
   .\build.ps1
   ```
   A chave **privada** fica em `%USERPROFILE%\.ragnaidle-desktop\issuer-keys\private-key.xml` (faça backup e **nunca** compartilhe ou faça commit). Somente a chave **pública** é embutida em `src\LicenseValidator.cs`.

2. **Testar no seu PC / emitir para um amigo:**
   - Abra `.\dist\RagnaIdleOptimizer.exe`, entre no jogo e clique em **"Copiar ID para ativação"** para copiar o `saveUuidHash`.
   - Para ativar diretamente em um perfil seu:
     ```powershell
     .\scripts\issue-license.ps1 -SaveUuidHash "<HASH_COPIADO>" -Profile default -Days 365 -Tier owner
     ```
   - Para gerar um arquivo para enviar a um amigo:
     ```powershell
     .\scripts\issue-license.ps1 -SaveUuidHash "<HASH_DO_AMIGO>" -Days 30 -Tier friend
     ```
     O arquivo gerado em `%USERPROFILE%\.ragnaidle-desktop\issued-licenses\license-<prefixo>.json` deve ser salvo pelo amigo como:
     `%USERPROFILE%\.ragnaidle-desktop\profiles\<conta>\license.json` (o app detecta automaticamente sem fechar o jogo).

## Recursos Principais

- **Multi-conta:** `--profile <conta>` com `Mutex` sanitizado e `userDataFolder` isolado em `%USERPROFILE%\.ragnaidle-desktop\profiles\<conta>\webview2`.
- **Configuração centralizada:** `%USERPROFILE%\.ragnaidle-desktop\profiles\<conta>\profile-config.json` (`Mutex` + escrita atômica).
- **Auto-update seguro:** `Updater.cs` + `manifest.json` (SemVer + SHA-256 + `no-cache`) com **hot-reload** em memória do `optimizer.user.js` sem derrubar o app ou a sessão do jogo.
- **Read-only + `detectSchemaDrift`:** dirty-check por `saveSeq + worldEpoch`, `safeSection`, debounce de `resize`, pausa em `document.hidden === true`, ring buffers limitados, schema fingerprint por perfil com diff (`+`/`-`/`~tipo`) e **"Copiar diagnóstico"** sanitizado (sem UUIDs/tokens crus).
- **Índice incremental de `inventory`:** `Map<uid, { refine, identified, aegis, sig }>` em chunks de 256 via `requestIdleCallback`/fallback com limpeza de UIDs removidos. Precedência fixa: `matFav` (hard veto) → `minRefineProtect` / `aegis` → `identified === false` (quarentena).
- **Otimizador (10 slots + 4 conteúdos):** `rightHand`, `leftHand`, `armor`, `garment`, `shoes`, `headTop`, `headMid`, `headLow`, `acc1`, `acc2` com avaliação em par para `acc1`/`acc2`, histerese (`minDeltaThreshold`), cruzamento com `stats`, `loadout`, `ascension`, cartas/gemas/skills (flag de confiança) e `currentMap`. Modos: **Torre**, **WB / Boss de Clã**, **Covil** e **Abismo** exibindo **De → Para**, **gap de próximo marco** e **sugestões** (`equip`, `stats`, `skills`, `ascension`, `refine`).
- **Fila de Aprovação atômica:** **Otimizar** calcula e enfileira sem mutação silenciosa; **"Auto-equipar"** existe somente como toggle explícito por ação/lote (nunca automático no load).

## Build e Publicação

```powershell
# Validação e build local
node --check optimizer.user.js
.\build.ps1

# Publicação SemVer (com validação bloqueante e rollback de tag em falha de push)
.\scripts\publish-release.ps1 -Bump patch -IncludeWorkflow -Push
```
