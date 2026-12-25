using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace RagnaIdleDesktop
{
    public sealed class UpdateResult
    {
        public bool Success { get; set; }
        public bool Updated { get; set; }
        public bool UpdateAvailable { get; set; }
        public bool HashDiffersSameVersion { get; set; }
        public bool HotReloadSupported { get; set; }
        public bool BinaryUpdateAvailable { get; set; }
        public bool BinaryUpdated { get; set; }
        public string Message { get; set; }
        public string LocalVersion { get; set; }
        public string RemoteVersion { get; set; }
        public string RemoteOptimizerVersion { get; set; }
        public string LocalSha256 { get; set; }
        public string RemoteSha256 { get; set; }
        public string LocalExeSha256 { get; set; }
        public string RemoteExeSha256 { get; set; }
        public string RemoteExeUrl { get; set; }
    }

    public sealed class UpdateDiagnostics
    {
        public string LastUpdateCheck { get; set; }
        public string LocalVersion { get; set; }
        public string RemoteVersion { get; set; }
        public bool Sha256Match { get; set; }
        public bool BinaryUpdateAvailable { get; set; }
        public bool ScriptUpdated { get; set; }
        public string FailureReason { get; set; }
    }

    public static class Updater
    {
        public const string AppVersion = GeneratedVersion.AppVersion;
        private const int StartupManifestTimeoutMs = 8000;
        private static UpdateDiagnostics _lastDiagnostics = new UpdateDiagnostics
        {
            LastUpdateCheck = string.Empty,
            LocalVersion = AppVersion,
            RemoteVersion = string.Empty,
            Sha256Match = false,
            BinaryUpdateAvailable = false,
            ScriptUpdated = false,
            FailureReason = string.Empty
        };

        public static UpdateDiagnostics LastDiagnostics
        {
            get { return _lastDiagnostics; }
        }

        private static void RecordDiagnostics(string localVer, string remoteVer, bool shaMatch, bool binaryAvail, bool scriptUpdated, string failureReason)
        {
            _lastDiagnostics = new UpdateDiagnostics
            {
                LastUpdateCheck = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ"),
                LocalVersion = localVer ?? AppVersion,
                RemoteVersion = remoteVer ?? string.Empty,
                Sha256Match = shaMatch,
                BinaryUpdateAvailable = binaryAvail,
                ScriptUpdated = scriptUpdated,
                FailureReason = failureReason ?? string.Empty
            };
        }

        public static void CleanupOldBinaryBackup(string appDir)
        {
            if (string.IsNullOrEmpty(appDir) || !Directory.Exists(appDir)) return;
            try
            {
                string[] olds = Directory.GetFiles(appDir, ExeFileName + "*.old");
                for (int i = 0; i < olds.Length; i++)
                {
                    TryDeleteFile(olds[i]);
                }
            }
            catch
            {
            }
        }
        private const string DefaultUpdateRepo = "Luis-Henrique-Marciniuk/Otimizador-ragnaidle-desktop";
        private const string ScriptFileName = "optimizer.user.js";
        private const string ExeFileName = "RagnaIdleOptimizer.exe";
        private const string ManifestFileName = "manifest.json";
        private const string UpdateSourceFileName = "update-source.txt";

        private static readonly Regex LocalVersionRegex =
            new Regex("const\\s+VERSION\\s*=\\s*'([^']+)'", RegexOptions.Compiled);

        private static readonly Regex RepoSlugRegex =
            new Regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", RegexOptions.Compiled);

        private static readonly Regex Sha256Regex =
            new Regex("^[0-9a-fA-F]{64}$", RegexOptions.Compiled);

        private static readonly Regex SemVerRegex =
            new Regex("^\\d+\\.\\d+\\.\\d+$", RegexOptions.Compiled);

        private static readonly HttpClient Http = CreateHttpClient();

        private static HttpClient CreateHttpClient()
        {
            HttpClient client = new HttpClient();
            client.Timeout = TimeSpan.FromSeconds(30);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("RagnaIdleOptimizer/" + AppVersion);
            client.DefaultRequestHeaders.CacheControl = new CacheControlHeaderValue
            {
                NoCache = true,
                NoStore = true,
                MustRevalidate = true
            };
            client.DefaultRequestHeaders.Pragma.ParseAdd("no-cache");
            return client;
        }

        private static async Task<string> GetStringNoCacheAsync(string url, int timeoutMs)
        {
            using (CancellationTokenSource cts = new CancellationTokenSource(timeoutMs > 0 ? timeoutMs : 30000))
            using (HttpRequestMessage req = new HttpRequestMessage(HttpMethod.Get, url))
            {
                req.Headers.CacheControl = new CacheControlHeaderValue
                {
                    NoCache = true,
                    NoStore = true,
                    MustRevalidate = true
                };
                req.Headers.Pragma.ParseAdd("no-cache");
                using (HttpResponseMessage resp = await Http.SendAsync(req, cts.Token).ConfigureAwait(false))
                {
                    resp.EnsureSuccessStatusCode();
                    return await resp.Content.ReadAsStringAsync().ConfigureAwait(false);
                }
            }
        }

        private static Task<string> GetStringNoCacheAsync(string url)
        {
            return GetStringNoCacheAsync(url, StartupManifestTimeoutMs);
        }

        private static async Task<byte[]> GetBytesNoCacheAsync(string url)
        {
            using (HttpRequestMessage req = new HttpRequestMessage(HttpMethod.Get, url))
            {
                req.Headers.CacheControl = new CacheControlHeaderValue
                {
                    NoCache = true,
                    NoStore = true,
                    MustRevalidate = true
                };
                req.Headers.Pragma.ParseAdd("no-cache");
                using (HttpResponseMessage resp = await Http.SendAsync(req).ConfigureAwait(false))
                {
                    resp.EnsureSuccessStatusCode();
                    return await resp.Content.ReadAsByteArrayAsync().ConfigureAwait(false);
                }
            }
        }

        private sealed class ManifestFetchResult
        {
            public UpdateResult Error;
            public string Repo;
            public string RemoteVersion;
            public string RemoteOptimizerVersion;
            public bool HotReload;
            public string ScriptUrl;
            public string RemoteSha256;
            public string LocalPath;
            public string LocalSha256;
            public string RemoteExeUrl;
            public string RemoteExeSha256;
            public string LocalExeSha256;
        }

        public static bool ValidateLocalManifest(string manifestPath, string repo, out string version, out string error)
        {
            version = string.Empty;
            error = string.Empty;

            if (string.IsNullOrEmpty(manifestPath) || !File.Exists(manifestPath))
            {
                error = "Arquivo manifest.json nao encontrado.";
                return false;
            }

            string json;
            try
            {
                json = File.ReadAllText(manifestPath, Encoding.UTF8);
            }
            catch (Exception ex)
            {
                error = "Falha ao ler manifest.json: " + ex.Message;
                return false;
            }

            string optVersion;
            bool hotReload;
            string scriptUrl;
            string sha256;
            string exeUrl;
            string exeSha256;
            return TryParseManifest(
                json,
                string.IsNullOrEmpty(repo) ? DefaultUpdateRepo : repo,
                out version,
                out optVersion,
                out hotReload,
                out scriptUrl,
                out sha256,
                out exeUrl,
                out exeSha256,
                out error);
        }

        private static async Task<ManifestFetchResult> FetchAndValidateManifestAsync(string appDir)
        {
            ManifestFetchResult res = new ManifestFetchResult();

            if (string.IsNullOrEmpty(appDir) || !Directory.Exists(appDir))
            {
                res.Error = Fail("Diretorio do aplicativo invalido.");
                return res;
            }

            string sourcePath = Path.Combine(appDir, UpdateSourceFileName);
            string repo;
            if (!File.Exists(sourcePath))
            {
                repo = DefaultUpdateRepo;
            }
            else
            {
                try
                {
                    repo = File.ReadAllText(sourcePath, Encoding.UTF8).Trim();
                }
                catch (Exception ex)
                {
                    res.Error = Fail("Nao foi possivel ler update-source.txt: " + ex.Message);
                    return res;
                }
            }

            if (!RepoSlugRegex.IsMatch(repo))
            {
                res.Error = Fail("Formato invalido em update-source.txt. Esperado: owner/repo.");
                return res;
            }

            string manifestUrl = string.Format(
                "https://github.com/{0}/releases/latest/download/{1}",
                repo,
                ManifestFileName);

            string manifestJson;
            try
            {
                manifestJson = await GetStringNoCacheAsync(manifestUrl).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                res.Error = Fail("Falha ao baixar manifest.json:\r\n" + manifestUrl + "\r\n\r\n" + ex.Message);
                return res;
            }

            string remoteVersion;
            string remoteOptVersion;
            bool hotReload;
            string scriptUrl;
            string remoteSha;
            string remoteExeUrl;
            string remoteExeSha;
            string parseError;

            if (!TryParseManifest(
                manifestJson,
                repo,
                out remoteVersion,
                out remoteOptVersion,
                out hotReload,
                out scriptUrl,
                out remoteSha,
                out remoteExeUrl,
                out remoteExeSha,
                out parseError))
            {
                res.Error = Fail("manifest.json invalido: " + parseError);
                return res;
            }

            string localPath = Path.Combine(appDir, ScriptFileName);
            string localSha = File.Exists(localPath) ? ComputeSha256(localPath) : string.Empty;
            string localExePath = Path.Combine(appDir, ExeFileName);
            string localExeSha = File.Exists(localExePath) ? ComputeSha256(localExePath) : string.Empty;

            res.Repo = repo;
            res.RemoteVersion = remoteVersion;
            res.RemoteOptimizerVersion = remoteOptVersion;
            res.HotReload = hotReload;
            res.ScriptUrl = scriptUrl;
            res.RemoteSha256 = remoteSha;
            res.LocalPath = localPath;
            res.LocalSha256 = localSha;
            res.RemoteExeUrl = remoteExeUrl;
            res.RemoteExeSha256 = remoteExeSha;
            res.LocalExeSha256 = localExeSha;
            return res;
        }

        public static Task<UpdateResult> CheckAvailableAsync()
        {
            return CheckAvailableAsync(AppDomain.CurrentDomain.BaseDirectory);
        }

        public static async Task<UpdateResult> CheckAvailableAsync(string appDir)
        {
            ManifestFetchResult fetch = await FetchAndValidateManifestAsync(appDir).ConfigureAwait(false);
            if (fetch.Error != null)
            {
                RecordDiagnostics(AppVersion, string.Empty, false, false, false, fetch.Error.Message);
                return fetch.Error;
            }

            bool hasLocalFile = File.Exists(fetch.LocalPath);
            string localVersion = ExtractLocalScriptVersion(fetch.LocalPath);
            string effectiveLocalVersion = !string.IsNullOrEmpty(localVersion)
                ? localVersion
                : (hasLocalFile ? AppVersion : string.Empty);

            bool shaDiffers = string.IsNullOrEmpty(fetch.LocalSha256) ||
                              !string.Equals(fetch.LocalSha256, fetch.RemoteSha256, StringComparison.OrdinalIgnoreCase);

            int cmp;
            if (!hasLocalFile)
            {
                cmp = 1;
            }
            else if (!string.IsNullOrEmpty(fetch.RemoteVersion) && !string.IsNullOrEmpty(effectiveLocalVersion))
            {
                cmp = CompareVersions(fetch.RemoteVersion, effectiveLocalVersion);
            }
            else
            {
                cmp = 0;
            }

            bool available = !hasLocalFile || (cmp > 0 && shaDiffers);
            bool hashDiffersSameVersion = hasLocalFile && shaDiffers && cmp == 0;
            bool binaryAvailable = !string.IsNullOrEmpty(fetch.RemoteExeUrl)
                && !string.IsNullOrEmpty(fetch.RemoteExeSha256)
                && CompareVersions(fetch.RemoteVersion, AppVersion) > 0
                && !string.Equals(fetch.LocalExeSha256, fetch.RemoteExeSha256, StringComparison.OrdinalIgnoreCase);

            string message;
            if (available)
            {
                message = string.Format(
                    "Atualizacao disponivel!\r\n\r\nRelease: v{0}\r\nLocal: {1}\r\nNovo SHA-256: {2}",
                    string.IsNullOrEmpty(fetch.RemoteVersion) ? "(nao informada)" : fetch.RemoteVersion.TrimStart('v', 'V'),
                    string.IsNullOrEmpty(effectiveLocalVersion) ? "(ausente)" : ("v" + effectiveLocalVersion.TrimStart('v', 'V')),
                    fetch.RemoteSha256);
            }
            else if (hashDiffersSameVersion)
            {
                message = string.Format(
                    "Mesma versao (v{0}), mas o SHA-256 local difere da release publicada.\r\n\r\nLocal: {1}\r\nRemoto: {2}\r\n\r\nUse 'Revalidar SHA-256 da release' para ressincronizar manualmente.",
                    effectiveLocalVersion.TrimStart('v', 'V'),
                    fetch.LocalSha256,
                    fetch.RemoteSha256);
            }
            else if (cmp < 0)
            {
                message = string.Format(
                    "Versao local esta a frente da release publicada (local v{0}, remota v{1}).",
                    effectiveLocalVersion.TrimStart('v', 'V'),
                    fetch.RemoteVersion.TrimStart('v', 'V'));
            }
            else
            {
                message = string.Format(
                    "Voce ja esta na versao mais recente.\r\n\r\nRelease: v{0}\r\nSHA-256: {1}",
                    string.IsNullOrEmpty(fetch.RemoteVersion) ? "(nao informada)" : fetch.RemoteVersion.TrimStart('v', 'V'),
                    fetch.LocalSha256);
            }

            RecordDiagnostics(effectiveLocalVersion, fetch.RemoteVersion, !shaDiffers, binaryAvailable, false, string.Empty);

            return new UpdateResult
            {
                Success = true,
                Updated = false,
                UpdateAvailable = available,
                HashDiffersSameVersion = hashDiffersSameVersion,
                HotReloadSupported = fetch.HotReload,
                BinaryUpdateAvailable = binaryAvailable,
                LocalVersion = effectiveLocalVersion,
                RemoteVersion = fetch.RemoteVersion,
                RemoteOptimizerVersion = fetch.RemoteOptimizerVersion,
                LocalSha256 = fetch.LocalSha256,
                RemoteSha256 = fetch.RemoteSha256,
                LocalExeSha256 = fetch.LocalExeSha256,
                RemoteExeSha256 = fetch.RemoteExeSha256,
                RemoteExeUrl = fetch.RemoteExeUrl,
                Message = message
            };
        }

        public static Task<UpdateResult> CheckAndUpdateAsync()
        {
            return CheckAndUpdateAsync(AppDomain.CurrentDomain.BaseDirectory, false);
        }

        public static Task<UpdateResult> CheckAndUpdateAsync(string appDir)
        {
            return CheckAndUpdateAsync(appDir, false);
        }

        public static async Task<UpdateResult> CheckAndUpdateAsync(string appDir, bool requireNewerVersion)
        {
            ManifestFetchResult fetch = await FetchAndValidateManifestAsync(appDir).ConfigureAwait(false);
            if (fetch.Error != null)
            {
                RecordDiagnostics(AppVersion, string.Empty, false, false, false, fetch.Error.Message);
                return fetch.Error;
            }

            string remoteVersion = fetch.RemoteVersion;
            string remoteOptVersion = fetch.RemoteOptimizerVersion;
            string scriptUrl = fetch.ScriptUrl;
            string remoteSha = fetch.RemoteSha256;
            string localPath = fetch.LocalPath;
            string localSha = fetch.LocalSha256;
            bool binaryAvailable = !string.IsNullOrEmpty(fetch.RemoteExeUrl)
                && !string.IsNullOrEmpty(fetch.RemoteExeSha256)
                && CompareVersions(remoteVersion, AppVersion) > 0
                && !string.Equals(fetch.LocalExeSha256, fetch.RemoteExeSha256, StringComparison.OrdinalIgnoreCase);

            string localVersion = ExtractLocalScriptVersion(localPath);
            string effectiveLocalVersion = !string.IsNullOrEmpty(localVersion)
                ? localVersion
                : (File.Exists(localPath) ? AppVersion : string.Empty);

            if (!string.IsNullOrEmpty(localSha) &&
                string.Equals(localSha, remoteSha, StringComparison.OrdinalIgnoreCase))
            {
                RecordDiagnostics(effectiveLocalVersion, remoteVersion, true, binaryAvailable, false, string.Empty);
                return new UpdateResult
                {
                    Success = true,
                    Updated = false,
                    UpdateAvailable = false,
                    HashDiffersSameVersion = false,
                    HotReloadSupported = fetch.HotReload,
                    BinaryUpdateAvailable = binaryAvailable,
                    LocalVersion = effectiveLocalVersion,
                    RemoteVersion = remoteVersion,
                    RemoteOptimizerVersion = remoteOptVersion,
                    LocalSha256 = localSha,
                    RemoteSha256 = remoteSha,
                    LocalExeSha256 = fetch.LocalExeSha256,
                    RemoteExeSha256 = fetch.RemoteExeSha256,
                    RemoteExeUrl = fetch.RemoteExeUrl,
                    Message = string.Format(
                        "Voce ja esta na versao mais recente.\r\n\r\nRelease: v{0}\r\nSHA-256: {1}",
                        string.IsNullOrEmpty(remoteVersion) ? "(nao informada)" : remoteVersion.TrimStart('v', 'V'),
                        localSha)
                };
            }

            if (requireNewerVersion && File.Exists(localPath))
            {
                if (!string.IsNullOrEmpty(effectiveLocalVersion) && !string.IsNullOrEmpty(remoteVersion))
                {
                    int cmp = CompareVersions(remoteVersion, effectiveLocalVersion);
                    if (cmp <= 0)
                    {
                        bool sameVersionDiffHash = cmp == 0;
                        return new UpdateResult
                        {
                            Success = true,
                            Updated = false,
                            UpdateAvailable = false,
                            HashDiffersSameVersion = sameVersionDiffHash,
                            HotReloadSupported = fetch.HotReload,
                            BinaryUpdateAvailable = binaryAvailable,
                            LocalVersion = effectiveLocalVersion,
                            RemoteVersion = remoteVersion,
                            RemoteOptimizerVersion = remoteOptVersion,
                            LocalSha256 = localSha,
                            RemoteSha256 = remoteSha,
                            LocalExeSha256 = fetch.LocalExeSha256,
                            RemoteExeSha256 = fetch.RemoteExeSha256,
                            RemoteExeUrl = fetch.RemoteExeUrl,
                            Message = sameVersionDiffHash
                                ? string.Format(
                                    "Nenhuma versao mais nova no GitHub (local v{0}, remota v{1}).\r\nO SHA-256 local difere da release publicada; use 'Revalidar SHA-256 da release' se quiser ressincronizar.",
                                    effectiveLocalVersion.TrimStart('v', 'V'),
                                    remoteVersion.TrimStart('v', 'V'))
                                : string.Format(
                                    "Nenhuma versao mais nova no GitHub (local v{0}, remota v{1}).",
                                    effectiveLocalVersion.TrimStart('v', 'V'),
                                    remoteVersion.TrimStart('v', 'V'))
                        };
                    }
                }
            }

            string tempPath = localPath + ".tmp";
            string backupPath = localPath + ".bak";

            try
            {
                if (File.Exists(tempPath))
                {
                    File.Delete(tempPath);
                }

                byte[] payload = await GetBytesNoCacheAsync(scriptUrl).ConfigureAwait(false);
                File.WriteAllBytes(tempPath, payload);

                string downloadedSha = ComputeSha256(tempPath);
                if (!string.Equals(downloadedSha, remoteSha, StringComparison.OrdinalIgnoreCase))
                {
                    TryDeleteFile(tempPath);
                    RecordDiagnostics(localVersion, remoteVersion, false, binaryAvailable, false, "sha256_mismatch");
                    return new UpdateResult
                    {
                        Success = false,
                        Updated = false,
                        RemoteVersion = remoteVersion,
                        RemoteOptimizerVersion = remoteOptVersion,
                        LocalSha256 = localSha,
                        RemoteSha256 = remoteSha,
                        Message = string.Format(
                            "Atualizacao abortada: SHA-256 do arquivo baixado nao confere.\r\n\r\nEsperado: {0}\r\nRecebido: {1}",
                            remoteSha,
                            downloadedSha)
                    };
                }

                bool hadLocalFile = File.Exists(localPath);
                if (hadLocalFile)
                {
                    if (File.Exists(backupPath))
                    {
                        File.Delete(backupPath);
                    }
                    File.Move(localPath, backupPath);
                }

                try
                {
                    File.Move(tempPath, localPath);
                }
                catch (Exception moveEx)
                {
                    if (hadLocalFile && File.Exists(backupPath) && !File.Exists(localPath))
                    {
                        try
                        {
                            File.Move(backupPath, localPath);
                        }
                        catch
                        {
                        }
                    }

                    TryDeleteFile(tempPath);
                    return new UpdateResult
                    {
                        Success = false,
                        Updated = false,
                        RemoteVersion = remoteVersion,
                        RemoteOptimizerVersion = remoteOptVersion,
                        LocalSha256 = localSha,
                        RemoteSha256 = remoteSha,
                        Message = "Falha ao substituir optimizer.user.js local: " + moveEx.Message
                    };
                }

                if (File.Exists(backupPath))
                {
                    TryDeleteFile(backupPath);
                }

                RecordDiagnostics(ExtractLocalScriptVersion(localPath), remoteVersion, true, binaryAvailable, true, string.Empty);

                return new UpdateResult
                {
                    Success = true,
                    Updated = true,
                    HotReloadSupported = fetch.HotReload,
                    BinaryUpdateAvailable = binaryAvailable,
                    LocalVersion = ExtractLocalScriptVersion(localPath),
                    RemoteVersion = remoteVersion,
                    RemoteOptimizerVersion = remoteOptVersion,
                    LocalSha256 = downloadedSha,
                    RemoteSha256 = remoteSha,
                    LocalExeSha256 = fetch.LocalExeSha256,
                    RemoteExeSha256 = fetch.RemoteExeSha256,
                    RemoteExeUrl = fetch.RemoteExeUrl,
                    Message = string.Format(
                        "optimizer.user.js atualizado com sucesso!\r\n\r\nRelease: v{0}\r\nOptimizer: v{1}\r\nSHA-256 validado: {2}",
                        string.IsNullOrEmpty(remoteVersion) ? "(nao informada)" : remoteVersion,
                        string.IsNullOrEmpty(remoteOptVersion) ? "(nao informada)" : remoteOptVersion,
                        downloadedSha)
                };
            }
            catch (Exception ex)
            {
                TryDeleteFile(tempPath);
                return new UpdateResult
                {
                    Success = false,
                    Updated = false,
                    RemoteVersion = remoteVersion,
                    RemoteOptimizerVersion = remoteOptVersion,
                    LocalSha256 = localSha,
                    RemoteSha256 = remoteSha,
                    Message = "Erro ao baixar ou aplicar atualizacao:\r\n" + ex.Message
                };
            }
        }

        public static string ExtractLocalScriptVersion(string filePath)
        {
            try
            {
                if (string.IsNullOrEmpty(filePath) || !File.Exists(filePath))
                {
                    return string.Empty;
                }
                string content = File.ReadAllText(filePath, Encoding.UTF8);
                Match m = LocalVersionRegex.Match(content);
                if (m.Success)
                {
                    return m.Groups[1].Value.Trim();
                }
            }
            catch
            {
            }
            return string.Empty;
        }

        public static int CompareVersions(string a, string b)
        {
            int[] pa = ParseVersionParts(a);
            int[] pb = ParseVersionParts(b);
            int max = Math.Max(pa.Length, pb.Length);
            for (int i = 0; i < max; i++)
            {
                int va = i < pa.Length ? pa[i] : 0;
                int vb = i < pb.Length ? pb[i] : 0;
                if (va != vb)
                {
                    return va.CompareTo(vb);
                }
            }
            return 0;
        }

        private static int[] ParseVersionParts(string v)
        {
            if (string.IsNullOrEmpty(v))
            {
                return new int[0];
            }
            string clean = v.Trim().TrimStart('v', 'V');
            string[] tokens = clean.Split('.');
            List<int> parts = new List<int>(tokens.Length);
            for (int i = 0; i < tokens.Length; i++)
            {
                int n;
                if (int.TryParse(tokens[i], out n))
                {
                    parts.Add(n);
                }
                else
                {
                    parts.Add(0);
                }
            }
            return parts.ToArray();
        }

        public static string ComputeSha256(string filePath)
        {
            using (FileStream stream = File.OpenRead(filePath))
            using (SHA256 sha256 = SHA256.Create())
            {
                byte[] hash = sha256.ComputeHash(stream);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++)
                {
                    sb.Append(hash[i].ToString("x2"));
                }
                return sb.ToString();
            }
        }

        public static async Task<UpdateResult> DownloadAndStageExeUpdateAsync(string appDir, string exeUrl, string expectedSha, string remoteVersion)
        {
            if (string.IsNullOrEmpty(appDir) || !Directory.Exists(appDir))
            {
                return Fail("Diretorio do aplicativo invalido.");
            }
            if (string.IsNullOrEmpty(exeUrl) || !Sha256Regex.IsMatch(expectedSha ?? string.Empty))
            {
                return Fail("URL ou SHA-256 do executavel invalidos.");
            }

            string exePath = Path.Combine(appDir, ExeFileName);
            string localSha = File.Exists(exePath) ? ComputeSha256(exePath) : string.Empty;
            if (!string.IsNullOrEmpty(localSha) && string.Equals(localSha, expectedSha, StringComparison.OrdinalIgnoreCase))
            {
                return new UpdateResult
                {
                    Success = true,
                    BinaryUpdated = false,
                    RemoteVersion = remoteVersion,
                    LocalExeSha256 = localSha,
                    RemoteExeSha256 = expectedSha,
                    Message = "O executavel ja esta atualizado (mesmo SHA-256)."
                };
            }

            string mutexKey;
            using (SHA256 h = SHA256.Create())
            {
                byte[] b = h.ComputeHash(Encoding.UTF8.GetBytes(appDir.ToLowerInvariant()));
                mutexKey = "Local\\RagnaIdleDesktop_ExeUpd_" + BitConverter.ToString(b, 0, 6).Replace("-", string.Empty);
            }

            Mutex mutex = null;
            bool acquired = false;
            string tempPath = exePath + ".update.tmp";
            string pidOldPath = exePath + "." + Process.GetCurrentProcess().Id + ".old";

            try
            {
                mutex = new Mutex(false, mutexKey);
                try { acquired = mutex.WaitOne(0); } catch (AbandonedMutexException) { acquired = true; }
                if (!acquired)
                {
                    return Fail("Outra janela ja esta atualizando o executavel. Aguarde alguns segundos.");
                }

                byte[] payload = await GetBytesNoCacheAsync(exeUrl).ConfigureAwait(false);
                if (File.Exists(tempPath)) File.Delete(tempPath);
                File.WriteAllBytes(tempPath, payload);

                string gotSha = ComputeSha256(tempPath);
                if (!string.Equals(gotSha, expectedSha, StringComparison.OrdinalIgnoreCase))
                {
                    TryDeleteFile(tempPath);
                    return Fail("Atualizacao do .exe abortada: SHA-256 nao confere.");
                }

                bool hadExe = File.Exists(exePath);
                if (hadExe)
                {
                    if (File.Exists(pidOldPath)) TryDeleteFile(pidOldPath);
                    File.Move(exePath, pidOldPath);
                }

                try
                {
                    File.Move(tempPath, exePath);
                }
                catch (Exception moveEx)
                {
                    if (hadExe && File.Exists(pidOldPath) && !File.Exists(exePath))
                    {
                        try { File.Move(pidOldPath, exePath); } catch { }
                    }
                    TryDeleteFile(tempPath);
                    return Fail("Falha ao substituir RagnaIdleOptimizer.exe: " + moveEx.Message);
                }

                return new UpdateResult
                {
                    Success = true,
                    BinaryUpdated = true,
                    RemoteVersion = remoteVersion,
                    LocalExeSha256 = gotSha,
                    RemoteExeSha256 = expectedSha,
                    RemoteExeUrl = exeUrl,
                    Message = string.Format("RagnaIdleOptimizer.exe atualizado para v{0} (SHA-256 validado).", (remoteVersion ?? string.Empty).TrimStart('v', 'V'))
                };
            }
            catch (Exception ex)
            {
                TryDeleteFile(tempPath);
                return Fail("Erro ao atualizar RagnaIdleOptimizer.exe: " + ex.Message);
            }
            finally
            {
                if (mutex != null)
                {
                    if (acquired) { try { mutex.ReleaseMutex(); } catch { } }
                    try { mutex.Dispose(); } catch { }
                }
            }
        }

        private static bool TryParseManifest(
            string json,
            string repo,
            out string version,
            out string optimizerVersion,
            out bool hotReload,
            out string scriptUrl,
            out string sha256,
            out string exeUrl,
            out string exeSha256,
            out string error)
        {
            version = string.Empty;
            optimizerVersion = string.Empty;
            hotReload = true;
            scriptUrl = string.Empty;
            sha256 = string.Empty;
            exeUrl = string.Empty;
            exeSha256 = string.Empty;
            error = string.Empty;

            Dictionary<string, object> root;
            try
            {
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                root = serializer.Deserialize<Dictionary<string, object>>(json);
            }
            catch (Exception ex)
            {
                error = "Erro ao interpretar JSON: " + ex.Message;
                return false;
            }

            if (root == null)
            {
                error = "JSON vazio.";
                return false;
            }

            version = ReadString(root, "version");
            optimizerVersion = ReadString(root, "optimizerVersion");
            object hrObj;
            if (root.TryGetValue("hotReload", out hrObj) && hrObj is bool)
            {
                hotReload = (bool)hrObj;
            }

            string cleanManifestVersion = version.TrimStart('v', 'V');
            if (string.IsNullOrEmpty(cleanManifestVersion) || !SemVerRegex.IsMatch(cleanManifestVersion))
            {
                error = "Campo 'version' ausente ou fora do formato SemVer X.Y.Z.";
                return false;
            }
            version = cleanManifestVersion;

            object filesObj;
            if (!root.TryGetValue("files", out filesObj))
            {
                error = "Campo 'files' ausente.";
                return false;
            }

            Dictionary<string, object> files = filesObj as Dictionary<string, object>;
            if (files == null)
            {
                error = "Campo 'files' nao e um objeto.";
                return false;
            }

            object optObj;
            if (!files.TryGetValue(ScriptFileName, out optObj))
            {
                error = "Entrada 'files[\"optimizer.user.js\"]' ausente.";
                return false;
            }

            Dictionary<string, object> optEntry = optObj as Dictionary<string, object>;
            if (optEntry == null)
            {
                error = "Entrada 'files[\"optimizer.user.js\"]' invalida.";
                return false;
            }

            scriptUrl = ReadString(optEntry, "url");
            sha256 = ReadString(optEntry, "sha256").ToLowerInvariant();

            if (!Sha256Regex.IsMatch(sha256))
            {
                error = "SHA-256 ausente ou invalido.";
                return false;
            }

            string allowedPrefix = string.Format("https://github.com/{0}/releases/download/", repo);
            if (string.IsNullOrEmpty(scriptUrl) ||
                !scriptUrl.StartsWith(allowedPrefix, StringComparison.OrdinalIgnoreCase) ||
                !scriptUrl.EndsWith("/" + ScriptFileName, StringComparison.OrdinalIgnoreCase))
            {
                error = "URL do script fora do padrao permitido para " + repo + ".";
                return false;
            }

            object exeObj;
            if (files.TryGetValue(ExeFileName, out exeObj))
            {
                Dictionary<string, object> exeEntry = exeObj as Dictionary<string, object>;
                if (exeEntry != null)
                {
                    string candidateUrl = ReadString(exeEntry, "url");
                    string candidateSha = ReadString(exeEntry, "sha256").ToLowerInvariant();
                    if (!string.IsNullOrEmpty(candidateUrl) &&
                        candidateUrl.StartsWith(allowedPrefix, StringComparison.OrdinalIgnoreCase) &&
                        candidateUrl.EndsWith("/" + ExeFileName, StringComparison.OrdinalIgnoreCase) &&
                        Sha256Regex.IsMatch(candidateSha))
                    {
                        exeUrl = candidateUrl;
                        exeSha256 = candidateSha;
                    }
                }
            }

            return true;
        }

        private static string ReadString(Dictionary<string, object> dict, string key)
        {
            object value;
            if (dict.TryGetValue(key, out value) && value != null)
            {
                return Convert.ToString(value).Trim();
            }
            return string.Empty;
        }

        private static void TryDeleteFile(string path)
        {
            try
            {
                if (File.Exists(path))
                {
                    File.Delete(path);
                }
            }
            catch
            {
            }
        }

        private static UpdateResult Fail(string message)
        {
            return new UpdateResult
            {
                Success = false,
                Updated = false,
                Message = message
            };
        }
    }
}
