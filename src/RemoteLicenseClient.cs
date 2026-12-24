using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace RagnaIdleDesktop
{
    public static class RemoteLicenseClient
    {
        public const string DefaultBaseUrl = "https://raw.githubusercontent.com/Luis-Henrique-Marciniuk/ragnaidle-licenses-public/main";
        private const int RequestTimeoutSeconds = 5;

        private static readonly Regex Sha256HexRegex =
            new Regex("^[0-9a-fA-F]{64}$", RegexOptions.Compiled);

        private static readonly HttpClient Http = CreateHttpClient();

        private sealed class HttpFetchResult
        {
            public bool ReachedServer;
            public HttpStatusCode StatusCode;
            public string Body;
        }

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

        private static async Task<HttpFetchResult> TryGetAsync(string url)
        {
            HttpFetchResult result = new HttpFetchResult();
            result.ReachedServer = false;
            result.Body = null;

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
                        result.ReachedServer = true;
                        result.StatusCode = resp.StatusCode;
                        if (resp.IsSuccessStatusCode)
                        {
                            result.Body = await resp.Content.ReadAsStringAsync().ConfigureAwait(false);
                        }
                    }
                }
            }
            catch
            {
                result.ReachedServer = false;
                result.Body = null;
            }

            return result;
        }

        public static Task<LicenseValidationResult> FetchAndSyncAsync(string profile, string currentSaveUuidHash)
        {
            return FetchAndSyncAsync(string.Empty, profile, currentSaveUuidHash);
        }

        public static async Task<LicenseValidationResult> FetchAndSyncAsync(
            string appDir,
            string profile,
            string currentSaveUuidHash)
        {
            string cleanSaveHash = (currentSaveUuidHash ?? string.Empty).Trim().ToLowerInvariant();
            if (string.IsNullOrEmpty(cleanSaveHash) || !Sha256HexRegex.IsMatch(cleanSaveHash))
            {
                LicenseValidator.PurgeInvalidResidualFiles(profile);
                return LicenseValidator.ValidateProfileLicense(profile, currentSaveUuidHash);
            }

            // Always remove any unsigned, corrupted, or wrong-key residual local files first.
            LicenseValidator.PurgeInvalidResidualFiles(profile);

            // 1) Fetch signed revoked.json from the pinned endpoint (no local URL overrides).
            List<RevokedEntry> revokedEntries = LicenseValidator.LoadCachedRevokedList(profile);
            HttpFetchResult revFetch = await TryGetAsync(DefaultBaseUrl + "/revoked.json").ConfigureAwait(false);
            if (revFetch.ReachedServer && revFetch.StatusCode == HttpStatusCode.OK && !string.IsNullOrEmpty(revFetch.Body))
            {
                RevokedListResult revResult = LicenseValidator.ValidateRevokedJson(revFetch.Body, LicenseValidator.PublicKeyXml);
                if (revResult.IsValid)
                {
                    LicenseValidator.SaveCachedRevokedList(profile, revFetch.Body);
                    revokedEntries = revResult.Entries;
                }
            }

            // 2) Fetch signed <saveUuidHash>.json from the pinned endpoint (zero-click activation).
            string deviceHash = LicenseValidator.ComputeDeviceHash();
            HttpFetchResult licFetch = await TryGetAsync(DefaultBaseUrl + "/" + cleanSaveHash + ".json").ConfigureAwait(false);

            if (licFetch.ReachedServer)
            {
                if (licFetch.StatusCode == HttpStatusCode.NotFound)
                {
                    // Explicit 404 from issuer endpoint: purge any stale local cache and fail closed.
                    LicenseValidator.DeleteLocalLicense(profile);
                    return LicenseValidator.CreateBlockedResult("missing", cleanSaveHash, deviceHash);
                }

                if (licFetch.StatusCode == HttpStatusCode.OK)
                {
                    LicenseValidationResult remoteResult = LicenseValidator.ValidateLicenseJson(
                        licFetch.Body,
                        cleanSaveHash,
                        deviceHash,
                        LicenseValidator.PublicKeyXml,
                        revokedEntries);

                    if (remoteResult.IsValid)
                    {
                        LicenseValidator.SaveProfileLicenseAtomic(profile, licFetch.Body);
                        return remoteResult;
                    }

                    // Any invalid/expired/revoked/mismatch response from server purges local cache and fails closed.
                    LicenseValidator.DeleteLocalLicense(profile);
                    return remoteResult;
                }
            }

            // 3) Offline / network / timeout / 5xx ONLY: fall back to cached license.json
            //    strictly if cryptographically valid (EmbeddedPublicKeyXml RS256), unexpired,
            //    matching saveUuidHash (+ optional deviceHash), and absent from verified revoked list.
            return LicenseValidator.ValidateProfileLicense(profile, cleanSaveHash, revokedEntries);
        }
    }
}
