# Otimizador RagnaIdle Desktop (`RagnaIdleOptimizer.exe`)

Aplicativo desktop Windows **100% local-first** (sem módulo de mercado, sem telemetria, sem servidores externos de terceiros, sem `creatorKey`) para **RagnaIdle** (`https://www.ragnaidle.com.br/play`).

Combina shell nativo **C# (.NET Framework 4.8 + Microsoft WebView2)** gerando **`RagnaIdleOptimizer.exe`** com **`optimizer.user.js`** (`LEGACY_AUTO = false` por padrão, UI bilíngue **PT-BR / EN** com identidade visual própria do RagnaIdle).

---

## Regras de Domínio

- **Grupo ativo:** exatamente **4 heróis** (`partySize = 4`).
- **Roster / classes:** catálogo com **16 classes distintas do RagnaIdle** (suporta contas com menos heróis criados; classes ainda não criadas aparecem marcadas como indisponíveis para troca imediata).
- **Sem módulo de mercado.**
- **Zero leitura/exposição de credenciais:** nunca lê, exibe ou envia `sb-*-auth-token` do Supabase.

## Licença Offline (C# — `LicenseValidator.cs`)

- Validada exclusivamente no **lado C#** em `%USERPROFILE%\.ragnaidle-desktop\profiles\<conta>\license.json`.
- Verifica assinatura criptográfica **RSA-2048 (`RS256`)** com chave pública embutida, `expiresAt`, vínculo obrigatório com **`saveUuidHash`** (SHA-256 do `<uuid>` de `idle-ragnarok-save-v3::<uuid>`, ignorando `::guest`) e suporte opcional a `deviceHash`.
- Formato canônico assinado:
  ```text
  RAGNAIDLE-LIC-V1|<licenseId>|<issuedAt>|<expiresAt>|<saveUuidHash>|<deviceHash>|<tier>
  ```
- Quando ausente, inválida, expirada ou vinculada a outro UUID/dispositivo: o **jogo permanece 100% aberto e jogável**, apenas o painel do otimizador fica bloqueado com banner PT-BR / EN e botão **"Copiar ID para ativação"** (copia somente `saveUuidHash`).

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
