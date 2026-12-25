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

## Card Hero "Melhor Time", Os Seis Arquétipos (Wiki Oficial) e Exportação 1-Clique

- **Catálogo oficial das 16 classes (`Base|Branch|Tier`):** mapeia corretamente Ramo A / Ramo B da Wiki oficial (ex.: `Swordman|A|third` = Rune Knight DPS, `Swordman|B|third` = Royal Guard Tank/Buffer, `Merchant|B|third` = Geneticist DPS, `Acolyte|A|third` = Arch Bishop Suporte, `Acolyte|B|third` = Sura DPS, `Archer|B|third` = Minstrel Suporte), mantendo taxonomia estrita de **3 papéis** (`dps`, `tank`, `support`, zero `flex`).
- **Motor "Os Seis Arquétipos" (`evaluateHeroArchetype`):** implementa as regras oficiais da Wiki (**Alcateia 630%**, **Harmonia 580%**, **Regência 520%**, **Letalidade 930%**, **Sentinela 960%**, **Encadear 500%**):
  - Piso de **40** pontos distribuídos na ficha / teto **130** (bônus de equipamento não destrava o piso).
  - Apenas o **maior arquétipo ativo** aplica; **Regência** exige buff de grupo (`PARTY_BUFF_SKILLS`, buffs individuais não contam) e **Sentinela** exige escudo/item na mão esquerda (`leftHand`).
  - Curva não linear de canal, **Despertar (`☆0`–`☆10`)** multiplicando todos os bônus da peça, afixos reais (`atk_pct`, `dano_dot`, `dano_perto`, `dano_longe`, `chefe`, `buff_pot`, `mdef_pierce`, `red_geral`, `raca_*`, `tam_*`, `ele_*`), gemas (`dot_mastery`, `guard_mastery`, etc.) e nós completos de Ascensão (`might`, `vigor`, `aegis`, `bulwark`, `lethal`, `packlord`, `blight`, `warden`, `slayer`, `attune`, `rampart`).
- **Modelo Hypercarry no WB / Boss de Clã:** empilha buffs multiplicativos de suportes dedicados e buffers híbridos de grupo (ex.: Royal Guard com `PA_GOSPEL` + `buff_pot`, Minstrel e Arch Bishop), favorecendo **1 DPS + 3 Suportes/Buffers** no WB enquanto **Torre** e **Abismo** priorizam sobrevivência.
- **Validar no Simulador Oficial (1 clique):** gera automaticamente o link `https://www.ragnaidle.com.br/wiki/builder#z=...` com a formação recomendada **e as trocas simuladas** (equipamentos com refino/`☆`, gemas, cartas, afixos, skills, loadout `{ c, s, p }`, ascensão da conta, homúnculo e pet) e abre no navegador padrão (Microsoft Edge) com resumo da exportação.
- **Motor DPS-first + fallback adaptativo de sobrevivência + Matriz por Conteúdo (Tempo Real):**
  - Prioriza **DPS líquido/efetivo primeiro** nos 4 modos (**WB / Boss**, **Torre**, **Covil**, **Abismo**) **sem viés artificial de Tank** (`tankMul = 1.0` no `dps_first`), com tabela interna de proveniência (`FORMULA_PROVENANCE`) separando o que vem do **`save_v3`**, da **Wiki/Simulador oficial** e de **aproximações de simulação** (sempre com flag de confiança).
  - **Arquétipos por função real & peso WB:** apenas arquétipos ofensivos escalam `burst`/DPS; **Sentinela** escala somente EHP/sobrevivência; **Regência** amplifica buffs de grupo. No WB, suportes dedicados têm peso **`1.0`** e Tanks híbridos com buff de grupo (ex.: `PA_GOSPEL`) têm peso fracionado (**`0.35`**) e menor DPS base, favorecendo **1 DPS + 3 Suportes**.
  - **Leitura real do save v3:** usa `hero.alive === false`, `hero.activeSkills`, `hero.classBranch`, `save.matFav` na raiz e inferência de slot/categoria (`rightHand`, `leftHand`..`acc2`, gemas e cartas) por `aegis`/`kind` (com confiança `medium` quando stats não vêm embutidos), além de contagem real de `chunksProcessed`/`sweeping`.
  - **Telemetria local de morte/wipe** (100% em `localStorage`, zero envio externo) + observador read-only do save v3: ao registrar morte/wipe/timeout (ou risco previsto de wipe alto na Torre/Abismo), classifica automaticamente a causa provável (`burst_physical`, `magic_elemental`, `dot_bleed`, `sustain_heal_gap` ou `frontline_break`) e executa um passe de realocação mínima **DPS → Sobrevivência**.
  - Exibe lado a lado **`Plano DPS Máximo`** vs. **`Plano de Sobrevivência`** (mostrando exatamente **`-X DPS/s` perdidos** para ganhar **`+Y% EHP`** e reduzir o risco de wipe), com aprovação explícita na Fila de Aprovação.
  - **Diagnóstico em tempo real ("O que falta para passar") & 6 conteúdos:** lê do save v3/DOM (com fallback de GET público anônimo somente-leitura em `https://www.ragnaidle.com.br/wiki`, `credentials: 'omit'`, cache diário e flag `stale`) o estado atual/travado de **WB: Freya**, **WB: Morroc**, **Boss do Clã**, **Torre de Thanatos**, **Abismo** e **Covil**, exibindo exatamente o que falta de DPS/s, EHP, mitigação/resistência elemental, sustain e piso 40 de arquétipo.
  - **Pré-filtro rápido por slot/arquétipo** (`freeBySlot`) + realocação completa deduplicada de equipamentos (10 slots incluindo `leftHand`), gemas, cartas, skills e atributos (respeitando `save.matFav`, `minRefineProtect` e `identified === false`).
  - **Domínios permitidos (lista fechada):**
    - `https://www.ragnaidle.com.br` (`/play` do jogo + GET público anônimo `/wiki`, sem cookies/auth/UUID/save/telemetria)
    - `https://raw.githubusercontent.com/Luis-Henrique-Marciniuk/ragnaidle-licenses-public/main/*` (licenças e revogações `RS256` do Fluxo B no lado C#)
    - `https://github.com/Luis-Henrique-Marciniuk/Otimizador-ragnaidle-desktop/releases/*` (auto-update verificado por `SHA-256`)
  - **Identidade visual RPG/RO e auto-update (`v1.0.1`):** ícone temático embutido (`assets/ragnaidle.ico` no `.exe`, janela e bandeja), tema metálico/dourado com badges por papel (`DPS`, `Tank`, `Suporte`), seletor explícito de alvos (**`1 (Boss)`**, **`3 (Pack/Mob)`**, **`5 (Farm/Wave)`**), indicador **Sobrevivência → DPS-first** sem contradições, botão **"Verificar atualização"** e banner **`vAtual → vNova`** com hot-reload seguro de script e troca de `.exe` via `.old`, registrando `lastUpdateCheck`, `remoteVersion`, `sha256Match` e motivo de falha na aba **`Diag.`**.
  - **Regras oficiais de Abismo & Pesadelo (`v1.0.1`):** modela os **4 mapas × 3 dificuldades** (`normal`, `pesadelo`, `abismo`), aplicando a regra especial **SOMENTE no Abismo** (nunca em Normal/Pesadelo): **`magma_3`** (MVP *Despair God Morroc*, **Sem Poções**, *Prova da Chama*: 55 min de Vigor sem wipe), **`varmundt_1`** (MVP *Ifrit*, **Enxame**, *Prova da Horda*: 50.000 monstros), **`rudus_3`** (MVP *Faceworm Queen*, **Névoa**, *Prova da Névoa*: 300 MVPs) e **`verus_3`** (MVP *Detardeurus*, **Couraça Arcana**, *Prova da Couraça*: 1.500 monstros numa só investida sem wipe). Inclui requisitos de desbloqueio (4 heróis no nv. 175 + 30 vitórias no MVP Normal + 3ª classe), Vigor (1h grátis/dia 00:00 BRT + 2 Zeny + 1 Cupom), revive 30s (50% HP), detecção ao vivo do veredito do jogo no DOM e contador opcional das 18 conquistas quando presentes no save v3.
  - **Transparência em tempo real & Boss do Clã (`v1.0.2`, release JS-only preservando reputação SmartScreen do `.exe`):** selo compacto de frescor (`save/DOM` / `wiki-cache` / `preset`, `saveSeq`/`worldEpoch`, `Atualizado há Xs`) e pulso visual após **"Atualizar"**, deduplicação estrita de UIDs por lote no **Resumo das mudanças** com indicação explícita `origem -> destino` (`Banco/Inv.` ou `Herói`) e aviso de conflito/skip, delta real na **Matriz por Conteúdo** (`dif. vs. atual` + motivo do quarteto coincidir ou mudar), e **4 tipos dinâmicos de Boss do Clã** (`gb_fire_brute`, `gb_undead_shadow`, `gb_holy_angel`, `gb_arcane_dragon`) com leitura ao vivo (`save v3`/`DOM`/GET anônimo `/wiki`) e seletor manual de contingência por perfil.
  - **Hard-gate de sobrevivência, veredito único e bloqueio de escudo duplicado (`v1.0.3`, JS-only):** quando `wipeProb >= threshold`, `frontlineBreak` ou gap de EHP/mitigação/res ocorrer, o simulador preserva um `tank` elegível do roster antes do ranking DPS-first; um único `survivalVerdict` alimenta topo, `GAP`, **`Por que este time?`** e **Matriz por Conteúdo** (zero contradição de texto); e `deduplicateAndAnnotateSimItems` bloqueia `itemId`/escudos duplicados no mesmo lote sem `transferSource` exclusivo validado.
  - **UX modular estilo Soulforge (7 abas), auto-equip imediato no toggle com barra de progresso (4 etapas), Log de Execução no Jogo e identidade visual RO (`v1.0.4`, `-ForceExe`):** ativar **"Permitir auto-equipar / aplicar"** (nunca no load inicial!) dispara `applyPartyAtomicAndAutoEquip` com barra de progresso/overlay em tempo real (`Etapa 1/4..4/4`, %, contagem de itens e aviso de espera) e rollback seguro se a gravação falhar; navegação separada em **`Otimizar`** (`Trocar de Time`), **`Quartetos`** (Matriz por Conteúdo + `Aplicar Formação`), **`Equipar`** (`Melhorar / Equipar` para 10 slots + `leftHand`, gemas e cartas), **`Skills & Stats`** (`Aplicar Skills & Atributos`), **`Fila`** (pendências, conflitos de UID e `Aplicar Fila`), **`Regras`** (vetos e backup `rio.lastSaveBackup::<profile>`) e **`Diag.`** (**Log de Execução no Jogo** persistente); reserva de UID **por maior ganho primeiro** em `deduplicateAndAnnotateSimItems`; ícone multi-resolução (16–256px) em [assets/ragnaidle.ico](assets/ragnaidle.ico) no `.exe`, janela e emblema da barra superior do WebView2; design RO/RagnaIdle com brasão SVG e badges distintos por papel.
  - **Botão único atômico e live-sync em memória (`v1.0.5`, JS-only):** consolida a aba **`Otimizar`** em um único botão principal **`Aplicar Tudo (Time + Equip + Skills & Stats)`** (com os atalhos de **`Quartetos`**, **`Equipar`** e **`Skills & Stats`** acionando o mesmo pipeline atômico `applyPartyAtomicAndAutoEquip`). Após `commitApprovedSaveV3`, executa **`syncSaveToLiveGameHost`** (bridge hooks, stores globais, probe limitado de React Fiber e eventos `storage` / `ragnaidle:save-updated` / `ragnaidle:state-sync`), relendo o estado vivo e registrando **`LIVE_SYNC_OK`**, **`LIVE_SYNC_PENDING`** ou **`FALLBACK_RELOAD`** no **Log de Execução no Jogo**. O aviso/botão **`Recarregar jogo`** aparece **somente** quando `LIVE_SYNC_OK === false`.
  - **Toggles explícitos e execução automática real (`v1.0.0`):**
    - **`Permitir auto-equipar / aplicar`** (persistido por perfil, **desligado por padrão**): ao clicar em **"Aprovar e Trocar Time Completo"**, **"Aplicar no jogo"** ou **"Aplicar selecionados / lote"**, executa automaticamente via bridge ao vivo ou mutação transacional do save v3 (com backup em `rio.lastSaveBackup::<profile>` e incremento de `saveSeq`) para: formação de 4 heróis, equipamentos dos 10 slots (`rightHand`..`acc2` + `leftHand` e transferência de banco), gemas/cartas com socket, atributos com pontos livres e `loadout.branch`/`skillPoints`.
    - **`Modo manual (checklist)`** (persistido por perfil, **desligado por padrão**): força revisão/checklist sem mutar o save. Nunca executa nada automaticamente ao abrir o jogo (`LEGACY_AUTO = false`).
    - Fallback honesto **`Manual no jogo`** apenas quando a ação exige operação sem mutação segura (ex.: respec pago com `statPoints === 0`, árvore de skills ou socket inexistente no save).
  - **Consistência de UX (`Fila`, `Quartetos` e `Regras`):** contador unificado **`Fila (N)`** sincronizado com o checklist manual pendente no jogo (**`Marcar feito`** / **`Concluir todos`** + **`Aplicar selecionados / lote`** vs. **`Aplicar no jogo`**), zero vazamento de texto de Covil em outros modos, legendas diretas de 1 linha em **`Quartetos`** e **`Regras`** e rótulos humanizados (**`Favorito (matFav)`**, **`Protegido +7`**, **`Não identificado`**).
  - **Botão "Atualizar"** recalcula em tempo real a **Matriz por Conteúdo** (**WB: Freya**, **WB: Morroc**, **Boss do Clã**, **Torre de Thanatos**, **Abismo**, **Covil**) invalidando cache por `saveSeq`, `worldEpoch`, alvos, `roleLocks`, telemetria local e estado ao vivo.
- **Ficha da Build inline + Resumo das mudanças:** toque em qualquer um dos 4 heróis recomendados para ver equipamentos (refino/`☆`), gemas, cartas, skills e atributos; e confira o **Resumo das mudanças** (com atalhos por categoria e top alterações) logo acima do botão **"Revisar e Trocar Time Completo (N mudanças)"**.
- **Interface humanizada e intuitiva (PT-BR / EN):**
  - Seletor direto **"Onde você vai jogar?"** (**WB / Boss**, **Torre**, **Covil**, **Abismo**) e campo **Alvos** (`1 (Boss)`, `3`, `5 (Farm)`).
  - Card Hero com estratégia, caixa **"Por que este time?"**, indicador de arquétipo por herói (`✓ Alcateia` / `✗ Piso < 40`), comparativo **Seu time atual** vs. **Time recomendado** em **DPS/s** (soma matemática exata) e **Outras combinações testadas (Top 3)**.
  - Categorias recolhidas por padrão, nomes de slots em português claro (**Arma**, **Capa**, **Armadura**, **Acessório 1/2**) e confiança legível (**Alta** / **Estimada** / **Parcial**).
  - Botão principal **"Revisar e Trocar Time Completo (N mudanças)"**: envia o pacote completo para a **Fila de Aprovação** com confirmação explícita (zero mutação automática no load).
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
