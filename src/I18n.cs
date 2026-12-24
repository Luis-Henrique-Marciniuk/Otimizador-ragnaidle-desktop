using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace RagnaIdleDesktop
{
    public static class I18n
    {
        public const string LangPtBr = "pt-BR";
        public const string LangEn = "en";

        private static readonly Dictionary<string, string> PtBr = BuildPtBr();
        private static readonly Dictionary<string, string> En = BuildEn();

        public static string Normalize(string lang)
        {
            if (!string.IsNullOrEmpty(lang) && lang.Trim().StartsWith("en", StringComparison.OrdinalIgnoreCase))
            {
                return LangEn;
            }
            return LangPtBr;
        }

        public static bool IsEnglish(string lang)
        {
            return string.Equals(Normalize(lang), LangEn, StringComparison.Ordinal);
        }

        public static string GetLangFilePath(string profile)
        {
            return ProfileConfigStore.GetConfigFilePath(profile);
        }

        public static string LoadProfileLang(string profile)
        {
            return Normalize(ProfileConfigStore.GetString(profile, "lang", LangPtBr));
        }

        public static string SaveProfileLang(string profile, string lang)
        {
            string normalized = Normalize(lang);
            ProfileConfigStore.SetString(profile, "lang", normalized);
            return normalized;
        }

        public static string T(string lang, string key)
        {
            Dictionary<string, string> table = IsEnglish(lang) ? En : PtBr;
            string value;
            if (table.TryGetValue(key, out value))
            {
                return value;
            }
            if (PtBr.TryGetValue(key, out value))
            {
                return value;
            }
            return key;
        }

        public static string Format(string lang, string key, params object[] args)
        {
            return string.Format(T(lang, key), args);
        }

        private static Dictionary<string, string> BuildPtBr()
        {
            Dictionary<string, string> d = new Dictionary<string, string>(StringComparer.Ordinal);
            d["btn.accounts"] = "Contas";
            d["btn.hotreload"] = "Hot-Reload";
            d["tip.hotreload"] = "Recarrega apenas o optimizer.user.js em memoria, sem derrubar o app ou a sessao do jogo";
            d["btn.reload"] = "Recarregar";
            d["tip.reload"] = "Recarrega a pagina do jogo e o optimizer.user.js nesta aba";
            d["btn.update"] = "Atualizar";
            d["tip.update"] = "Procura nova versao SemVer oficial no GitHub Releases";
            d["btn.revalidate"] = "Revalidar SHA-256";
            d["btn.autoupdate.on"] = "Auto-Update: ON";
            d["btn.autoupdate.off"] = "Auto-Update: OFF";
            d["tip.autoupdate"] = "Baixa novas releases SemVer e aplica hot-reload do optimizer.user.js";
            d["btn.lang"] = "PT-BR";
            d["tip.lang"] = "Alternar idioma entre PT-BR e EN";
            d["btn.exit"] = "Sair";
            d["tip.exit"] = "Fecha o aplicativo completamente";
            d["badge.pending.zero"] = "Fila: 0";
            d["badge.pending.n"] = "Fila: {0}";
            d["tip.queue.empty"] = "Nenhuma acao pendente na fila. Clique para abrir o painel do Optimizer.";
            d["tip.queue.pending"] = "{0} acao(oes) aguardando aprovacao:\n{1}\n\nClique para abrir a Fila de Aprovacao.";
            d["tip.addtab"] = "Abrir outra conta em nova aba (+) - botao direito: gerenciar contas";

            d["tray.diag"] = "Diagnostico / Avancado";
            d["tray.tooltip.auto.on"] = "Auto:ON";
            d["tray.tooltip.auto.off"] = "Auto:OFF";
            d["tray.tooltip.queue"] = "Fila:{0}";

            d["tray.show"] = "Mostrar janela";
            d["tray.accounts"] = "Gerenciar contas...";
            d["tray.hotreload"] = "Hot-reload optimizer.user.js";
            d["tray.reload"] = "Recarregar pagina + script";
            d["tray.update"] = "Verificar atualizacao";
            d["tray.revalidate"] = "Revalidar SHA-256 da release";
            d["tray.autoupdate.on"] = "Atualizacao automatica: ON";
            d["tray.autoupdate.off"] = "Atualizacao automatica: OFF";
            d["tray.lang"] = "Idioma: PT-BR (mudar para EN)";
            d["tray.folder"] = "Abrir pasta";
            d["tray.exit"] = "Sair";
            d["tray.assistant.on"] = "Modo Assistente: ON (somente leitura)";
            d["tray.assistant.off"] = "Modo Assistente: OFF";
            d["tray.pending"] = "Fila de Aprovacao: {0} pendente(s)";
            d["tray.state.running"] = "Rodando";
            d["tray.state.paused"] = "Pausado";
            d["tray.state.assistant"] = "Assistente (read-only)";
            d["tray.state.stopped"] = "Parada de seguranca";
            d["tray.state.update"] = "Atualizacao disponivel";
            d["tray.minimized.title"] = "RagnaIdle Desktop";
            d["tray.minimized.body"] = "O app continua rodando na bandeja. Use 'Sair' no menu da bandeja para encerrar.";

            d["acct.title"] = "Gerenciar Contas — RagnaIdle Desktop";
            d["acct.info"] = "Cada conta tem login e WebView2 isolados (%USERPROFILE%\\.ragnaidle-desktop\\profiles\\<conta>\\webview2):";
            d["acct.open"] = "Aberta";
            d["acct.closed"] = "Fechada";
            d["acct.current"] = "(atual)";
            d["acct.openTabs"] = "Abrir em aba(s)";
            d["acct.openWin"] = "Nova janela";
            d["acct.remove"] = "Remover";
            d["acct.newLabel"] = "Nova conta (ex.: alt1, conta2, farm):";
            d["acct.addOpen"] = "Adicionar && Abrir";
            d["acct.pickOne"] = "Marque ou selecione pelo menos uma conta.";
            d["acct.noRemoveDefault"] = "O perfil 'default' nao pode ser removido.";
            d["acct.alreadyOtherWin"] = "A conta '{0}' ja esta aberta em outra janela. Ela foi colocada em foco.";
            d["acct.quickTitle"] = "Nova aba de conta";
            d["acct.quickPrompt"] = "Escolha uma conta salva ou digite um nome novo:";
            d["acct.openBtn"] = "Abrir aba";
            d["acct.cancelBtn"] = "Cancelar";

            d["msg.updateTitle"] = "RagnaIdle Desktop - Atualizacao";
            d["msg.shaTitle"] = "RagnaIdle Desktop - Revalidar SHA-256";
            d["msg.reloadAfterUpd"] = "Deseja aplicar hot-reload do novo optimizer.user.js agora (sem recarregar o jogo)?";
            d["msg.reloadAfterSha"] = "Deseja aplicar hot-reload do optimizer.user.js ressincronizado agora?";
            d["msg.shaDiffPrompt"] = "Mesma versao (v{0}), mas o SHA-256 local difere da release publicada.\r\n\r\nLocal:  {1}\r\nRemoto: {2}\r\n\r\nDeseja baixar e ressincronizar agora?";
            d["msg.shaNewerPrompt"] = "Ha uma release mais nova disponivel (v{0}).\r\n\r\nDeseja baixar e aplicar hot-reload agora?";
            d["msg.wv2Missing"] = "O Microsoft Edge WebView2 Runtime nao foi encontrado neste PC.\r\nInstale o WebView2 Runtime para abrir o RagnaIdle Desktop.";
            d["msg.hotReloaded"] = "Hot-reload concluido: optimizer.user.js atualizado sem derrubar o app ou a sessao do jogo.";
            d["msg.autoUpdTitle"] = "Atualizacao automatica";
            d["msg.autoUpdOn"] = "Ativada: novas versoes SemVer do optimizer.user.js serao baixadas e aplicadas por hot-reload.";
            d["msg.autoUpdOff"] = "Desativada: voce sera apenas notificado quando houver versao SemVer mais nova.";
            d["msg.updAvail"] = "Nova versao encontrada ({0}). Use 'Atualizar' para instalar.";
            d["msg.pendingTitle"] = "{0} acao(oes) pronta(s) para revisar";
            d["msg.pendingBody"] = "Abra a janela para revisar e aprovar.";
            d["msg.safetyTitle"] = "Parada de seguranca";
            d["msg.error"] = "Erro";

            d["upd.banner.ready"] = "Novo optimizer.user.js ({0}) pronto para hot-reload (sessao do jogo preservada).";
            d["upd.banner.deferred"] = "Hot-reload ({0}) adiado — aplicando em {1} min.";
            d["upd.banner.waitingQueue"] = "Aguardando fim da Fila de Aprovacao para hot-reload ({0})...";
            d["upd.banner.exeReady"] = "Nova versao do aplicativo ({0}) disponivel.";
            d["upd.btn.reloadNow"] = "Hot-Reload agora";
            d["upd.btn.defer"] = "Adiar (5 min)";
            d["upd.btn.updateExe"] = "Atualizar .exe";
            d["upd.exeRestarting"] = "RagnaIdleOptimizer.exe atualizado! Reiniciando...";
            d["lic.waitingSave"] = "Otimizador bloqueado: entre no jogo para detectar seu save v3 (::guest e ignorado).";
            d["lic.missing"] = "Otimizador bloqueado: licenca offline (license.json) nao encontrada para este perfil.";
            d["lic.invalidJson"] = "Otimizador bloqueado: license.json invalido ou corrompido.";
            d["lic.invalidSig"] = "Otimizador bloqueado: assinatura criptografica invalida em license.json.";
            d["lic.expired"] = "Otimizador bloqueado: licenca offline expirada ({0}).";
            d["lic.uuidMismatch"] = "Otimizador bloqueado: license.json pertence a outro saveUuidHash.";
            d["lic.deviceMismatch"] = "Otimizador bloqueado: license.json vinculado a outro dispositivo.";
            d["lic.revoked"] = "Otimizador bloqueado: esta licenca foi revogada.";
            d["lic.copyId"] = "Copiar ID para ativacao";
            d["lic.copied"] = "ID copiado (saveUuidHash)!";
            d["lic.noSaveYet"] = "Save v3 ainda nao detectado.";
            d["lic.revalidate"] = "Revalidar";
            d["lic.checking"] = "Validando licenca...";
            d["lic.import"] = "Importar license.json";
            d["lic.importTitle"] = "Selecionar license.json";
            d["lic.importOk"] = "Licenca importada e validada com sucesso!";
            d["lic.importInvalid"] = "Arquivo invalido, expirado, revogado ou de outro ID.";
            d["lic.openProfileDir"] = "Pasta do perfil";
            return d;
        }

        private static Dictionary<string, string> BuildEn()
        {
            Dictionary<string, string> d = new Dictionary<string, string>(StringComparer.Ordinal);
            d["btn.accounts"] = "Accounts";
            d["btn.hotreload"] = "Hot-Reload";
            d["tip.hotreload"] = "Reloads only optimizer.user.js in-place without closing the app or dropping the game session";
            d["btn.reload"] = "Reload";
            d["tip.reload"] = "Reloads the game page and optimizer.user.js in this tab";
            d["btn.update"] = "Update";
            d["tip.update"] = "Check for a newer official SemVer release on GitHub Releases";
            d["btn.revalidate"] = "Revalidate SHA-256";
            d["btn.autoupdate.on"] = "Auto-Update: ON";
            d["btn.autoupdate.off"] = "Auto-Update: OFF";
            d["tip.autoupdate"] = "Automatically download newer SemVer releases and hot-reload optimizer.user.js";
            d["btn.lang"] = "EN";
            d["tip.lang"] = "Switch language between PT-BR and EN";
            d["btn.exit"] = "Exit";
            d["tip.exit"] = "Close the application completely";
            d["badge.pending.zero"] = "Queue: 0";
            d["badge.pending.n"] = "Queue: {0}";
            d["tip.queue.empty"] = "No pending actions in the queue. Click to open the Optimizer panel.";
            d["tip.queue.pending"] = "{0} action(s) awaiting approval:\n{1}\n\nClick to open the Approval Queue.";
            d["tip.addtab"] = "Open another account in a new tab (+) - right-click: manage accounts";

            d["tray.diag"] = "Diagnostics / Advanced";
            d["tray.tooltip.auto.on"] = "Auto:ON";
            d["tray.tooltip.auto.off"] = "Auto:OFF";
            d["tray.tooltip.queue"] = "Queue:{0}";

            d["tray.show"] = "Show window";
            d["tray.accounts"] = "Manage accounts...";
            d["tray.hotreload"] = "Hot-reload optimizer.user.js";
            d["tray.reload"] = "Reload page + script";
            d["tray.update"] = "Check for updates";
            d["tray.revalidate"] = "Revalidate release SHA-256";
            d["tray.autoupdate.on"] = "Auto-Update: ON";
            d["tray.autoupdate.off"] = "Auto-Update: OFF";
            d["tray.lang"] = "Language: EN (switch to PT-BR)";
            d["tray.folder"] = "Open folder";
            d["tray.exit"] = "Exit";
            d["tray.assistant.on"] = "Assistant Mode: ON (read-only)";
            d["tray.assistant.off"] = "Assistant Mode: OFF";
            d["tray.pending"] = "Approval Queue: {0} pending";
            d["tray.state.running"] = "Running";
            d["tray.state.paused"] = "Paused";
            d["tray.state.assistant"] = "Assistant (read-only)";
            d["tray.state.stopped"] = "Safety stop";
            d["tray.state.update"] = "Update available";
            d["tray.minimized.title"] = "RagnaIdle Desktop";
            d["tray.minimized.body"] = "Still running in the system tray. Use 'Exit' in the tray menu to quit.";

            d["acct.title"] = "Manage Accounts — RagnaIdle Desktop";
            d["acct.info"] = "Each account has isolated login/WebView2 (%USERPROFILE%\\.ragnaidle-desktop\\profiles\\<account>\\webview2):";
            d["acct.open"] = "Open";
            d["acct.closed"] = "Closed";
            d["acct.current"] = "(current)";
            d["acct.openTabs"] = "Open in tab(s)";
            d["acct.openWin"] = "New window";
            d["acct.remove"] = "Remove";
            d["acct.newLabel"] = "New account (e.g., alt1, acc2, farm):";
            d["acct.addOpen"] = "Add && Open";
            d["acct.pickOne"] = "Check or select at least one account.";
            d["acct.noRemoveDefault"] = "The 'default' profile cannot be removed.";
            d["acct.alreadyOtherWin"] = "Account '{0}' is already open in another window. It has been brought to focus.";
            d["acct.quickTitle"] = "New account tab";
            d["acct.quickPrompt"] = "Pick a saved account or type a new name:";
            d["acct.openBtn"] = "Open tab";
            d["acct.cancelBtn"] = "Cancel";

            d["msg.updateTitle"] = "RagnaIdle Desktop - Update";
            d["msg.shaTitle"] = "RagnaIdle Desktop - Revalidate SHA-256";
            d["msg.reloadAfterUpd"] = "Hot-reload the new optimizer.user.js now (without reloading the game)?";
            d["msg.reloadAfterSha"] = "Hot-reload the resynchronized optimizer.user.js now?";
            d["msg.shaDiffPrompt"] = "Same version (v{0}), but local SHA-256 differs from the published release.\r\n\r\nLocal:  {1}\r\nRemote: {2}\r\n\r\nDownload and resynchronize now?";
            d["msg.shaNewerPrompt"] = "A newer release is available (v{0}).\r\n\r\nDownload and hot-reload now?";
            d["msg.wv2Missing"] = "Microsoft Edge WebView2 Runtime was not found on this PC.\r\nInstall WebView2 Runtime to run RagnaIdle Desktop.";
            d["msg.hotReloaded"] = "Hot-reload complete: optimizer.user.js updated without restarting the app or dropping the game session.";
            d["msg.autoUpdTitle"] = "Auto-Update";
            d["msg.autoUpdOn"] = "Enabled: newer SemVer optimizer.user.js releases will be downloaded and hot-reloaded.";
            d["msg.autoUpdOff"] = "Disabled: you will only be notified when a newer SemVer release is available.";
            d["msg.updAvail"] = "New version found ({0}). Use 'Update' to install.";
            d["msg.pendingTitle"] = "{0} action(s) ready to review";
            d["msg.pendingBody"] = "Open the window to review and approve.";
            d["msg.safetyTitle"] = "Safety stop";
            d["msg.error"] = "Error";

            d["upd.banner.ready"] = "New optimizer.user.js ({0}) ready to hot-reload (game session preserved).";
            d["upd.banner.deferred"] = "Hot-reload ({0}) deferred — applying in {1} min.";
            d["upd.banner.waitingQueue"] = "Waiting for Approval Queue to finish before hot-reload ({0})...";
            d["upd.banner.exeReady"] = "New desktop app version ({0}) available.";
            d["upd.btn.reloadNow"] = "Hot-Reload now";
            d["upd.btn.defer"] = "Defer (5 min)";
            d["upd.btn.updateExe"] = "Update .exe";
            d["upd.exeRestarting"] = "RagnaIdleOptimizer.exe updated! Restarting...";
            d["lic.waitingSave"] = "Optimizer locked: sign in to the game to detect your v3 save (::guest is ignored).";
            d["lic.missing"] = "Optimizer locked: offline license (license.json) not found for this profile.";
            d["lic.invalidJson"] = "Optimizer locked: invalid or corrupted license.json.";
            d["lic.invalidSig"] = "Optimizer locked: invalid cryptographic signature in license.json.";
            d["lic.expired"] = "Optimizer locked: offline license expired ({0}).";
            d["lic.uuidMismatch"] = "Optimizer locked: license.json belongs to a different saveUuidHash.";
            d["lic.deviceMismatch"] = "Optimizer locked: license.json is bound to another device.";
            d["lic.revoked"] = "Optimizer locked: this license has been revoked.";
            d["lic.copyId"] = "Copy activation ID";
            d["lic.copied"] = "Activation ID copied (saveUuidHash)!";
            d["lic.noSaveYet"] = "v3 save not detected yet.";
            d["lic.revalidate"] = "Revalidate";
            d["lic.checking"] = "Validating license...";
            d["lic.import"] = "Import license.json";
            d["lic.importTitle"] = "Select license.json";
            d["lic.importOk"] = "License imported and validated successfully!";
            d["lic.importInvalid"] = "File is invalid, expired, revoked, or belongs to another ID.";
            d["lic.openProfileDir"] = "Profile folder";
            return d;
        }
    }
}
