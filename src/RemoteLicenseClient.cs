using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace RagnaIdleDesktop
{
    public static class RemoteLicenseClient
    {
        public const string DefaultBaseUrl = "https://raw.githubusercontent.com/Luis-Henrique-Marciniuk/ragnaidle-licenses-public/main";
        public const string LicenseSourceFileName = "license-source.txt";
        private const int RequestTimeoutSeconds = 5;

        private static readonly Regex Sha256HexRegex =
            new Regex("^[0-9a-fA-F]{64}$", RegexOptions.Compiled);

        private static readonly HttpClient Http = CreateHttpClient();

        private static HttpClient CreateHttpClient()
        {
            HttpClientHandler handler = new HttpClientHandler();
            handler.UseCookies = false;
            handler.AllowAutoRedirect = true;

            HttpClient client = new HttpClient(handler, true);
            client.Timeout = TimeSpan.FromSeconds(RequestTimeoutSeconds);
            client.DefaultRequestHeaders.CacheControl = new CacheControlHeaderValue
            {
                NoCache = true,
                NoStore = true,
                MustRevalidate = true
            };
            client.DefaultRequestHeaders.Pragma.ParseAdd("no-cache");
            return client;
        }

        public static string ResolveBaseUrl(string appDir, string profile)
        {
            string[] candidates = new string[]
            {
                Path.Combine(ProfileManager.GetProfileDataDir(profile), LicenseSourceFileName),
                string.IsNullOrEmpty(appDir) ? string.Empty : Path.Combine(appDir, LicenseSourceFileName)
            };

            for (int i = 0; i < candidates.Length; i++)
            {
                string path = candidates[i];
                if (string.IsNullOrEmpty(path) || !File.Exists(path))
                {
                    continue;
                }
                try
                {
                    string raw = File.ReadAllText(path, Encoding.UTF8).Trim().TrimEnd('/');
                    Uri uri;
                    if (Uri.TryCreate(raw, UriKind.Absolute, out uri) &&
                        string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase) &&
                        string.IsNullOrEmpty(uri.Query) &&
                        string.IsNullOrEmpty(uri.Fragment))
                    {
                        return raw;
                    }
                }
                catch
                {
                }
            }

            return DefaultBaseUrl;
        }

        private static async Task<string> TryGetStringAsync(string url)
        {
            try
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
                        if (!resp.IsSuccessStatusCode)
                        {
                            return null;
                        }
                        return await resp.Content.ReadAsStringAsync().ConfigureAwait(false);
                    }
                }
            }
            catch
            {
                return null;
            }
        }

        public static async Task<LicenseValidationResult> FetchAndSyncAsync(
            string appDir,
            string profile,
            string currentSaveUuidHash)
        {
            string cleanSaveHash = (currentSaveUuidHash ?? string.Empty).Trim().ToLowerInvariant();
            if (string.IsNullOrEmpty(cleanSaveHash) || !Sha256HexRegex.IsMatch(cleanSaveHash))
            {
                return LicenseValidator.ValidateProfileLicense(profile, currentSaveUuidHash);
            }

            string baseUrl = ResolveBaseUrl(appDir, profile);

            // 1) Fetch signed revoked.json (silently fall back to cached revoked list on offline/404/invalid).
            List<RevokedEntry> revokedEntries = LicenseValidator.LoadCachedRevokedList(profile);
            string remoteRevokedRaw = await TryGetStringAsync(baseUrl + "/revoked.json").ConfigureAwait(false);
            if (!string.IsNullOrEmpty(remoteRevokedRaw))
            {
                RevokedListResult revResult = LicenseValidator.ValidateRevokedJson(remoteRevokedRaw, LicenseValidator.PublicKeyXml);
                if (revResult.IsValid)
                {
                    LicenseValidator.SaveCachedRevokedList(profile, remoteRevokedRaw);
                    revokedEntries = revResult.Entries;
                }
            }

            // 2) Fetch signed <saveUuidHash>.json (zero-click remote activation).
            string deviceHash = LicenseValidator.ComputeDeviceHash();
            string remoteLicRaw = await TryGetStringAsync(baseUrl + "/" + cleanSaveHash + ".json").ConfigureAwait(false);
            if (!string.IsNullOrEmpty(remoteLicRaw))
            {
                LicenseValidationResult remoteResult = LicenseValidator.ValidateLicenseJson(
                    remoteLicRaw,
                    cleanSaveHash,
                    deviceHash,
                    LicenseValidator.PublicKeyXml,
                    revokedEntries);

                if (remoteResult.IsValid)
                {
                    LicenseValidator.SaveProfileLicenseAtomic(profile, remoteLicRaw);
                    return remoteResult;
                }

                if (string.Equals(remoteResult.StatusCode, "revoked", StringComparison.OrdinalIgnoreCase))
                {
                    return remoteResult;
                }
            }

            // 3) Silent fallback to local license.json validated against latest verified revoked list.
            return LicenseValidator.ValidateProfileLicense(profile, cleanSaveHash, revokedEntries);
        }
    }
}
