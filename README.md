# Otimizador RagnaIdle Desktop (`RagnaIdleOptimizer.exe`)

Aplicativo desktop Windows **100% local-first** (sem módulo de mercado, sem telemetria, sem servidores externos de terceiros e sem chaves de criador) para **RagnaIdle** (`https://www.ragnaidle.com.br/play`).

Combina shell nativo **C# (.NET Framework 4.8 + Microsoft WebView2)** gerando **`RagnaIdleOptimizer.exe`** com **`optimizer.user.js`** (`LEGACY_AUTO = false` por padrão, UI bilíngue **PT-BR / EN** com identidade visual própria do RagnaIdle).

---

## Regras de Domínio

- **Grupo ativo:** exatamente **4 heróis** (`partySize = 4`).
- **Roster / classes:** catálogo com **16 classes distintas do RagnaIdle** (suporta contas com menos heróis criados; classes ainda não criadas aparecem marcadas como indisponíveis para troca imediata).
- **Sem módulo de mercado.**
- **Zero leitura/exposição de credenciais:** nunca lê, exibe ou envia tokens de sessão do Supabase.

## Ativação Remota Assinada Zero-Clique (Fluxo B — C# `RemoteLicenseClient.cs` + `LicenseValidator.cs`)

- Validada exclusivamente no **lado C#** com chave pública RSA-2048 (`RS256`) embutida (byte a byte idêntica a `ragnaidle-license-issuer/config/public-key.xml`).
- Ao detectar o `saveUuidHash` (SHA-256 de `<uuid>` em `idle-ragnarok-save-v3::<uuid>`, ignorando `::guest`) ou ao clicar em **"Revalidar"**, o cliente consulta via GET somente-leitura (timeout 5s, sem cookies, sem headers de auth/rastreamento):
  - `https://raw.githubusercontent.com/Luis-Henrique-Marciniuk/ragnaidle-licenses-public/main/revoked.json` (assinado em `RS256` / `RAGNAIDLE-REV-V1`, com cache local anti-rollback em `revoked-cache.json`)
  - `https://raw.githubusercontent.com/Luis-Henrique-Marciniuk/ragnaidle-licenses-public/main/<saveUuidHash>.json` (assinado em `RS256` / `RAGNAIDLE-LIC-V1`)
- Cache local usado apenas como resiliência/fallback **somente em falha de rede/offline/5xx**, sempre validado contra assinatura `RS256` (`EmbeddedPublicKeyXml`), `expiresAt`, `saveUuidHash` e ausência em `revoked.json`. Qualquer resposta HTTP 404 ou arquivo local inválido/corrompido/de outra chave/revogado é automaticamente purgado e falha fechado (zero override local de URL, zero fluxo manual de licença, zero flags de bypass).
- O `optimizer.user.js` exige um nonce criptográfico de sessão emitido exclusivamente pelo shell C# após validação no Fluxo B; em estado bloqueado, executa teardown completo (DOM, estilos, timers, listeners e `__rioDebug`), mantendo o **jogo 100% aberto e jogável** e exibindo somente **"Copiar ID para ativação"** (`saveUuidHash`) e **"Revalidar"** (PT-BR / EN).

## Card Hero "Melhor Time", Simulações Detalhadas (Antes → Depois) e Fila de Aprovação

- **Card Hero "Melhor Time" + Simulador de Dano (no topo da aba Otimizar):**
  - Seletor rápido dos 4 modos obrigatórios (**Torre**, **WB / Boss de Clã**, **Covil**, **Abismo**).
  - Comparativo explícito de dano estimado **Atual (Antes)** vs. **Proposto (Depois)** em **DPS/s** (delta absoluto e percentual) + gap para o próximo marco (`milestoneGap`), com destaque dedicado para **WB / Boss de Clã**.
  - Grade compacta dos **4 heróis propostos** (entre as 16 classes do RagnaIdle), respeitando `roleLocks` por `hero.id` e marcando classes ainda não criadas como indisponíveis para troca imediata.
  - Botão principal **"Aprovar e Trocar Time Completo"**: agrupa o pacote de troca do time (formação de 4 + slots/loadout) na **Fila de Aprovação** e exige confirmação explícita do usuário antes de executar.
- **Resumo expansível por categoria (6 domínios, Antes → Depois):**
  - **Equipamentos** (10 slots `rightHand`..`acc2` + par `acc1`/`acc2`, refino/ascension)
  - **Gemas** (encaixe, remoção, troca, tier/nível)
  - **Cartas** (adição, remoção, troca por slot)
  - **Skills** (alocação, prioridade, rotação/branch)
  - **Atributos** (distribuição de stats, caps/limiares, histerese `minDeltaThreshold`)
  - **Personagens** (formação/troca no grupo de 4 entre as 16 classes do RagnaIdle, `roleLocks` por `hero.id`)
- Cada item exibe **De → Para**, ganho estimado (**DPS/s** e `/h`), delta de gap para o próximo marco (`milestoneGap`), custo/recursos e flag de confiança (`high` / `medium` / `low`).
- **Aprovação obrigatória e feedback real por etapa:** nenhuma alteração é aplicada sem aprovação explícita por item ou lote na Fila de Aprovação. **"Auto-equipar"** é proibido no load e restrito a toggle explícito após aprovação. Cada etapa exibe status claro (**`OK`**, **`Pendente no jogo`** ou **`Falhou`**).
- **Diagnóstico de execução:** indicador explícito de modo (**Simulação / Read-only** vs. **Enviando comando de troca ao jogo**) e log curto da última execução (timestamp, `saveSeq`/`worldEpoch` antes e depois, aplicados vs. bloqueados por confiança/schema drift).

## Build e Publicação

```powershell
# Validação e build local
node --check optimizer.user.js
.\build.ps1 -ForceExe

# Publicação SemVer (com validação bloqueante e rollback de tag em falha de push)
.\scripts\publish-release.ps1 -Bump patch -Push
```
