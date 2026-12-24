using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace RagnaIdleDesktop
{
    public sealed class RevokedEntry
    {
        public string SaveUuidHash { get; set; }
        public string LicenseId { get; set; }
        public string RevokedAt { get; set; }
        public string Reason { get; set; }
    }

    public sealed class RevokedListResult
    {
        public bool IsValid { get; set; }
        public string StatusCode { get; set; }
        public string UpdatedAt { get; set; }
        public DateTime UpdatedAtUtc { get; set; }
        public List<RevokedEntry> Entries { get; set; }
    }

    public sealed class LicenseValidationResult
    {
        public bool IsValid { get; set; }
        public string StatusCode { get; set; }
        public string SaveUuidHash { get; set; }
        public string DeviceHash { get; set; }
        public string ExpiresAt { get; set; }
        public string LicenseId { get; set; }
        public string Tier { get; set; }
    }

    public static class LicenseValidator
    {
        public const string LicenseFileName = "license.json";
        public const string RevokedCacheFileName = "revoked-cache.json";
        private const string PayloadPrefix = "RAGNAIDLE-LIC-V1";
        private const string RevokedPayloadPrefix = "RAGNAIDLE-REV-V1";
        private const string RequiredAlg = "RS256";

        // Public RSA-2048 key (XML format) used exclusively for offline and remote license signature verification.
        // Must stay byte-for-byte identical to ragnaidle-license-issuer/config/public-key.xml.
        // NEVER store or commit any private key in this repository.
        private const string EmbeddedPublicKeyXml =
            "<RSAKeyValue><Modulus>sVTo0HWSDZg2KrjCM8H8dStLdrZLG/gGIR/gc/xmA2R+x1WqOeoBZAVZ9EjF6oi0k1i18/3wWky183WGWj1awAbgfEjg1f+HFxw6GGlRV6tr3S4LehZk+fhObVlSq6eyucEWN2G5FzzY+y/lQtjN3PpwpiIVi0Bxt4qnoXTB0px2Sr9HbAhC0zL/AB6g8U33Tj+WflYcMUg8Q3eIqMVWfgXZ5j+D+Ao2wPkIkcxQThhPVUvuF1VUgPnRPSA3iDYaKFYWTV76cdcrt0zJ0960Vm4+pclKGu4SpbaFZD1ZXVG+Qc3pqLXQtcO8yczc32LrEoxivmXEoN74CB0ned+z8Q==</Modulus><Exponent>AQAB</Exponent></RSAKeyValue>";

        private static readonly Regex Sha256HexRegex =
            new Regex("^[0-9a-fA-F]{64}$", RegexOptions.Compiled);

        private static readonly HashSet<string> AllowedLicenseKeys = new HashSet<string>(StringComparer.Ordinal)
        {
            "schemaVersion",
            "licenseId",
            "issuedAt",
            "expiresAt",
            "saveUuidHash",
            "deviceHash",
            "tier",
            "alg",
            "signature"
        };

        private static readonly HashSet<string> AllowedRevokedRootKeys = new HashSet<string>(StringComparer.Ordinal)
        {
            "schemaVersion",
            "updatedAt",
            "revoked",
            "alg",
            "signature"
        };

        private static readonly HashSet<string> AllowedRevokedEntryKeys = new HashSet<string>(StringComparer.Ordinal)
        {
            "saveUuidHash",
            "licenseId",
            "revokedAt",
            "reason"
        };

        public static string PublicKeyXml
        {
            get { return EmbeddedPublicKeyXml; }
        }

        public static string GetLicenseFilePath(string profile)
        {
            return Path.Combine(ProfileManager.GetProfileDataDir(profile), LicenseFileName);
        }

        public static string GetRevokedCacheFilePath(string profile)
        {
            return Path.Combine(ProfileManager.GetProfileDataDir(profile), RevokedCacheFileName);
        }

        public static string ComputeSha256Hex(string input)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(input ?? string.Empty);
            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(bytes);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++)
                {
                    sb.Append(hash[i].ToString("x2"));
                }
                return sb.ToString();
            }
        }

        public static string ComputeDeviceHash()
        {
            string seed = string.Empty;
            try
            {
                using (RegistryKey key = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)
                    .OpenSubKey("SOFTWARE\\Microsoft\\Cryptography"))
                {
                    if (key != null)
                    {
                        object guid = key.GetValue("MachineGuid");
                        if (guid != null)
                        {
                            seed = Convert.ToString(guid).Trim();
                        }
                    }
                }
            }
            catch
            {
            }

            if (string.IsNullOrEmpty(seed))
            {
                seed = Environment.MachineName + "|" + Environment.UserName;
            }

            return ComputeSha256Hex("RAGNAIDLE-DEV-V1|" + seed.ToLowerInvariant());
        }

        public static string BuildCanonicalPayload(
            string licenseId,
            string issuedAt,
            string expiresAt,
            string saveUuidHashLower,
            string deviceHashLower,
            string tier)
        {
            return string.Join("|", new string[]
            {
                PayloadPrefix,
                (licenseId ?? string.Empty).Trim(),
                (issuedAt ?? string.Empty).Trim(),
                (expiresAt ?? string.Empty).Trim(),
                (saveUuidHashLower ?? string.Empty).Trim().ToLowerInvariant(),
                (deviceHashLower ?? string.Empty).Trim().ToLowerInvariant(),
                (tier ?? string.Empty).Trim()
            });
        }

        public static string BuildRevokedCanonicalPayload(string updatedAt, List<RevokedEntry> sortedEntries)
        {
            List<string> parts = new List<string>();
            parts.Add(RevokedPayloadPrefix);
            parts.Add((updatedAt ?? string.Empty).Trim());
            if (sortedEntries != null)
            {
                for (int i = 0; i < sortedEntries.Count; i++)
                {
                    RevokedEntry e = sortedEntries[i];
                    parts.Add(
                        (e.SaveUuidHash ?? string.Empty) + ":" +
                        (e.LicenseId ?? string.Empty) + ":" +
                        (e.RevokedAt ?? string.Empty) + ":" +
                        (e.Reason ?? string.Empty));
                }
            }
            return string.Join("|", parts.ToArray());
        }

        public static RevokedListResult ValidateRevokedJson(string rawJson, string publicKeyXml)
        {
            if (string.IsNullOrEmpty(rawJson))
            {
                return CreateRevokedResult(false, "invalid_json", string.Empty, DateTime.MinValue, new List<RevokedEntry>());
            }

            Dictionary<string, object> root;
            try
            {
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                serializer.MaxJsonLength = 512 * 1024;
                root = serializer.Deserialize<Dictionary<string, object>>(rawJson);
            }
            catch
            {
                return CreateRevokedResult(false, "invalid_json", string.Empty, DateTime.MinValue, new List<RevokedEntry>());
            }

            if (root == null)
            {
                return CreateRevokedResult(false, "invalid_json", string.Empty, DateTime.MinValue, new List<RevokedEntry>());
            }

            foreach (string k in root.Keys)
            {
                if (!AllowedRevokedRootKeys.Contains(k))
                {
                    return CreateRevokedResult(false, "extra_field", string.Empty, DateTime.MinValue, new List<RevokedEntry>());
                }
            }

            string alg = ReadString(root, "alg");
            string updatedAtStr = ReadString(root, "updatedAt");
            string signatureB64 = ReadString(root, "signature");

            object revokedObj;
            if (!string.Equals(alg, RequiredAlg, StringComparison.OrdinalIgnoreCase) ||
                string.IsNullOrEmpty(updatedAtStr) ||
                string.IsNullOrEmpty(signatureB64) ||
                !root.TryGetValue("revoked", out revokedObj) ||
                revokedObj == null ||
                revokedObj is string ||
                !(revokedObj is System.Collections.IEnumerable))
            {
                return CreateRevokedResult(false, "invalid_json", updatedAtStr, DateTime.MinValue, new List<RevokedEntry>());
            }

            DateTime updatedAtUtc;
            if (!DateTime.TryParse(
                updatedAtStr,
                CultureInfo.InvariantCulture,
                DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal,
                out updatedAtUtc))
            {
                return CreateRevokedResult(false, "invalid_json", updatedAtStr, DateTime.MinValue, new List<RevokedEntry>());
            }

            List<RevokedEntry> entries = new List<RevokedEntry>();
            foreach (object item in (System.Collections.IEnumerable)revokedObj)
            {
                Dictionary<string, object> dict = item as Dictionary<string, object>;
                if (dict == null)
                {
                    return CreateRevokedResult(false, "invalid_json", updatedAtStr, updatedAtUtc, new List<RevokedEntry>());
                }
                foreach (string ek in dict.Keys)
                {
                    if (!AllowedRevokedEntryKeys.Contains(ek))
                    {
                        return CreateRevokedResult(false, "extra_field", updatedAtStr, updatedAtUtc, new List<RevokedEntry>());
                    }
                }

                string hash = ReadString(dict, "saveUuidHash").ToLowerInvariant();
                if (!Sha256HexRegex.IsMatch(hash))
                {
                    return CreateRevokedResult(false, "invalid_json", updatedAtStr, updatedAtUtc, new List<RevokedEntry>());
                }

                string licId = ReadString(dict, "licenseId");
                string revAt = ReadString(dict, "revokedAt");
                string reason = ReadString(dict, "reason");
                if (string.IsNullOrEmpty(reason))
                {
                    reason = "manual";
                }

                RevokedEntry entry = new RevokedEntry();
                entry.SaveUuidHash = hash;
                entry.LicenseId = licId;
                entry.RevokedAt = revAt;
                entry.Reason = reason;
                entries.Add(entry);
            }

            entries.Sort(CompareRevokedEntries);
            string payload = BuildRevokedCanonicalPayload(updatedAtStr, entries);
            if (!VerifyRsaSha256(payload, signatureB64, publicKeyXml))
            {
                return CreateRevokedResult(false, "invalid_signature", updatedAtStr, updatedAtUtc, new List<RevokedEntry>());
            }

            return CreateRevokedResult(true, "valid", updatedAtStr, updatedAtUtc, entries);
        }

        private static int CompareRevokedEntries(RevokedEntry a, RevokedEntry b)
        {
            int c = string.Compare(a.SaveUuidHash, b.SaveUuidHash, StringComparison.OrdinalIgnoreCase);
            if (c != 0) return c;
            c = string.Compare(a.LicenseId, b.LicenseId, StringComparison.OrdinalIgnoreCase);
            if (c != 0) return c;
            c = string.Compare(a.RevokedAt, b.RevokedAt, StringComparison.OrdinalIgnoreCase);
            if (c != 0) return c;
            return string.Compare(a.Reason, b.Reason, StringComparison.OrdinalIgnoreCase);
        }

        public static bool IsLicenseRevoked(string licenseId, string saveUuidHash, List<RevokedEntry> revokedEntries)
        {
            if (revokedEntries == null || revokedEntries.Count == 0)
            {
                return false;
            }

            string cleanLicId = (licenseId ?? string.Empty).Trim();
            string cleanSaveHash = (saveUuidHash ?? string.Empty).Trim().ToLowerInvariant();

            for (int i = 0; i < revokedEntries.Count; i++)
            {
                RevokedEntry entry = revokedEntries[i];
                if (entry == null) continue;

                string rLic = (entry.LicenseId ?? string.Empty).Trim();
                string rHash = (entry.SaveUuidHash ?? string.Empty).Trim().ToLowerInvariant();

                if (!string.IsNullOrEmpty(rLic) && string.Equals(rLic, cleanLicId, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
                if (string.IsNullOrEmpty(rLic) && !string.IsNullOrEmpty(cleanSaveHash) && string.Equals(rHash, cleanSaveHash, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }

            return false;
        }

        public static List<RevokedEntry> LoadCachedRevokedList(string profile)
        {
            string path = GetRevokedCacheFilePath(profile);
            try
            {
                if (!File.Exists(path))
                {
                    return new List<RevokedEntry>();
                }
                string raw = File.ReadAllText(path, Encoding.UTF8);
                RevokedListResult res = ValidateRevokedJson(raw, EmbeddedPublicKeyXml);
                if (res.IsValid && res.Entries != null)
                {
                    return res.Entries;
                }
                TryDeleteFile(path);
            }
            catch
            {
                TryDeleteFile(path);
            }
            return new List<RevokedEntry>();
        }

        public static void DeleteLocalLicense(string profile)
        {
            TryDeleteFile(GetLicenseFilePath(profile));
        }

        public static void PurgeInvalidResidualFiles(string profile)
        {
            string revPath = GetRevokedCacheFilePath(profile);
            List<RevokedEntry> validRevoked = new List<RevokedEntry>();
            if (File.Exists(revPath))
            {
                try
                {
                    string rawRev = File.ReadAllText(revPath, Encoding.UTF8);
                    RevokedListResult revRes = ValidateRevokedJson(rawRev, EmbeddedPublicKeyXml);
                    if (revRes.IsValid && revRes.Entries != null)
                    {
                        validRevoked = revRes.Entries;
                    }
                    else
                    {
                        TryDeleteFile(revPath);
                    }
                }
                catch
                {
                    TryDeleteFile(revPath);
                }
            }

            string licPath = GetLicenseFilePath(profile);
            if (File.Exists(licPath))
            {
                try
                {
                    string rawLic = File.ReadAllText(licPath, Encoding.UTF8);
                    Dictionary<string, object> root = DeserializeStrict(rawLic);
                    if (root == null || !AreLicenseKeysAllowed(root))
                    {
                        TryDeleteFile(licPath);
                        return;
                    }
                    string alg = ReadString(root, "alg");
                    string licId = ReadString(root, "licenseId");
                    string issuedAt = ReadString(root, "issuedAt");
                    string expiresAt = ReadString(root, "expiresAt");
                    string saveHash = ReadString(root, "saveUuidHash").ToLowerInvariant();
                    string devHash = ReadString(root, "deviceHash").ToLowerInvariant();
                    string tier = ReadString(root, "tier");
                    string sig = ReadString(root, "signature");
                    if (!string.Equals(alg, RequiredAlg, StringComparison.OrdinalIgnoreCase) ||
                        string.IsNullOrEmpty(licId) ||
                        string.IsNullOrEmpty(expiresAt) ||
                        string.IsNullOrEmpty(sig) ||
                        !Sha256HexRegex.IsMatch(saveHash))
                    {
                        TryDeleteFile(licPath);
                        return;
                    }
                    string payload = BuildCanonicalPayload(licId, issuedAt, expiresAt, saveHash, devHash, tier);
                    if (!VerifyRsaSha256(payload, sig, EmbeddedPublicKeyXml) || IsLicenseRevoked(licId, saveHash, validRevoked))
                    {
                        TryDeleteFile(licPath);
                    }
                }
                catch
                {
                    TryDeleteFile(licPath);
                }
            }
        }

        public static LicenseValidationResult CreateBlockedResult(string statusCode, string saveUuidHash, string deviceHash)
        {
            return CreateResult(false, statusCode, saveUuidHash, deviceHash, string.Empty, string.Empty, string.Empty);
        }

        private static bool AreLicenseKeysAllowed(Dictionary<string, object> root)
        {
            foreach (string k in root.Keys)
            {
                if (!AllowedLicenseKeys.Contains(k))
                {
                    return false;
                }
            }
            return true;
        }

        private static Dictionary<string, object> DeserializeStrict(string rawJson)
        {
            if (string.IsNullOrEmpty(rawJson)) return null;
            JavaScriptSerializer serializer = new JavaScriptSerializer();
            serializer.MaxJsonLength = 64 * 1024;
            return serializer.Deserialize<Dictionary<string, object>>(rawJson);
        }

        private static void TryDeleteFile(string path)
        {
            try
            {
                if (!string.IsNullOrEmpty(path) && File.Exists(path))
                {
                    File.Delete(path);
                }
            }
            catch
            {
            }
        }

        public static bool SaveCachedRevokedList(string profile, string rawJson)
        {
            RevokedListResult incoming = ValidateRevokedJson(rawJson, EmbeddedPublicKeyXml);
            if (!incoming.IsValid)
            {
                return false;
            }

            try
            {
                string path = GetRevokedCacheFilePath(profile);
                if (File.Exists(path))
                {
                    string existingRaw = File.ReadAllText(path, Encoding.UTF8);
                    RevokedListResult existing = ValidateRevokedJson(existingRaw, EmbeddedPublicKeyXml);
                    if (existing.IsValid && incoming.UpdatedAtUtc < existing.UpdatedAtUtc)
                    {
                        // Refuse stale rollback of revocation list.
                        return false;
                    }
                }
                WriteFileAtomic(path, rawJson);
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static bool SaveProfileLicenseAtomic(string profile, string rawJson)
        {
            try
            {
                string path = GetLicenseFilePath(profile);
                WriteFileAtomic(path, rawJson);
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static void WriteFileAtomic(string path, string content)
        {
            string dir = Path.GetDirectoryName(path);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
            {
                Directory.CreateDirectory(dir);
            }
            string tmpPath = path + ".tmp";
            File.WriteAllText(tmpPath, content, new UTF8Encoding(false));
            File.Copy(tmpPath, path, true);
            if (File.Exists(tmpPath))
            {
                File.Delete(tmpPath);
            }
        }

        public static LicenseValidationResult ValidateProfileLicense(string profile, string currentSaveUuidHash)
        {
            List<RevokedEntry> cachedRevoked = LoadCachedRevokedList(profile);
            return ValidateProfileLicense(profile, currentSaveUuidHash, cachedRevoked);
        }

        public static LicenseValidationResult ValidateProfileLicense(
            string profile,
            string currentSaveUuidHash,
            List<RevokedEntry> revokedEntries)
        {
            string deviceHash = ComputeDeviceHash();
            string cleanSaveHash = (currentSaveUuidHash ?? string.Empty).Trim().ToLowerInvariant();

            if (string.IsNullOrEmpty(cleanSaveHash) || !Sha256HexRegex.IsMatch(cleanSaveHash))
            {
                return CreateResult(false, "waiting_save", string.Empty, deviceHash, string.Empty, string.Empty, string.Empty);
            }

            string licensePath = GetLicenseFilePath(profile);
            if (!File.Exists(licensePath))
            {
                return CreateResult(false, "missing", cleanSaveHash, deviceHash, string.Empty, string.Empty, string.Empty);
            }

            string rawJson;
            try
            {
                rawJson = File.ReadAllText(licensePath, Encoding.UTF8);
            }
            catch
            {
                return CreateResult(false, "invalid_json", cleanSaveHash, deviceHash, string.Empty, string.Empty, string.Empty);
            }

            LicenseValidationResult res = ValidateLicenseJson(rawJson, cleanSaveHash, deviceHash, EmbeddedPublicKeyXml, revokedEntries);
            if (!res.IsValid && (res.StatusCode == "invalid_json" || res.StatusCode == "invalid_signature" || res.StatusCode == "revoked"))
            {
                TryDeleteFile(licensePath);
            }
            return res;
        }

        public static LicenseValidationResult ValidateLicenseJson(
            string rawJson,
            string currentSaveUuidHash,
            string currentDeviceHash,
            string publicKeyXml)
        {
            return ValidateLicenseJson(rawJson, currentSaveUuidHash, currentDeviceHash, publicKeyXml, null);
        }

        public static LicenseValidationResult ValidateLicenseJson(
            string rawJson,
            string currentSaveUuidHash,
            string currentDeviceHash,
            string publicKeyXml,
            List<RevokedEntry> revokedEntries)
        {
            string cleanSaveHash = (currentSaveUuidHash ?? string.Empty).Trim().ToLowerInvariant();
            string cleanDeviceHash = (currentDeviceHash ?? string.Empty).Trim().ToLowerInvariant();

            if (string.IsNullOrEmpty(rawJson))
            {
                return CreateResult(false, "invalid_json", cleanSaveHash, cleanDeviceHash, string.Empty, string.Empty, string.Empty);
            }

            Dictionary<string, object> root;
            try
            {
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                serializer.MaxJsonLength = 64 * 1024;
                root = serializer.Deserialize<Dictionary<string, object>>(rawJson);
            }
            catch
            {
                return CreateResult(false, "invalid_json", cleanSaveHash, cleanDeviceHash, string.Empty, string.Empty, string.Empty);
            }

            if (root == null)
            {
                return CreateResult(false, "invalid_json", cleanSaveHash, cleanDeviceHash, string.Empty, string.Empty, string.Empty);
            }

            if (!AreLicenseKeysAllowed(root))
            {
                return CreateResult(false, "invalid_json", cleanSaveHash, cleanDeviceHash, string.Empty, string.Empty, string.Empty);
            }

            string alg = ReadString(root, "alg");
            string licenseId = ReadString(root, "licenseId");
            string issuedAtStr = ReadString(root, "issuedAt");
            string expiresAtStr = ReadString(root, "expiresAt");
            string licSaveHash = ReadString(root, "saveUuidHash").ToLowerInvariant();
            string licDeviceHash = ReadString(root, "deviceHash").ToLowerInvariant();
            string tier = ReadString(root, "tier");
            string signatureB64 = ReadString(root, "signature");

            if (!string.Equals(alg, RequiredAlg, StringComparison.OrdinalIgnoreCase) ||
                string.IsNullOrEmpty(licenseId) ||
                string.IsNullOrEmpty(expiresAtStr) ||
                string.IsNullOrEmpty(signatureB64) ||
                !Sha256HexRegex.IsMatch(licSaveHash))
            {
                return CreateResult(false, "invalid_json", cleanSaveHash, cleanDeviceHash, expiresAtStr, licenseId, tier);
            }

            if (!string.IsNullOrEmpty(licDeviceHash) && !Sha256HexRegex.IsMatch(licDeviceHash))
            {
                return CreateResult(false, "invalid_json", cleanSaveHash, cleanDeviceHash, expiresAtStr, licenseId, tier);
            }

            DateTime expiresUtc;
            if (!DateTime.TryParse(
                expiresAtStr,
                CultureInfo.InvariantCulture,
                DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal,
                out expiresUtc))
            {
                return CreateResult(false, "invalid_json", cleanSaveHash, cleanDeviceHash, expiresAtStr, licenseId, tier);
            }

            if (!string.IsNullOrEmpty(issuedAtStr))
            {
                DateTime issuedUtc;
                if (!DateTime.TryParse(
                    issuedAtStr,
                    CultureInfo.InvariantCulture,
                    DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal,
                    out issuedUtc) || issuedUtc > expiresUtc)
                {
                    return CreateResult(false, "invalid_json", cleanSaveHash, cleanDeviceHash, expiresAtStr, licenseId, tier);
                }
            }

            string payload = BuildCanonicalPayload(licenseId, issuedAtStr, expiresAtStr, licSaveHash, licDeviceHash, tier);
            if (!VerifyRsaSha256(payload, signatureB64, publicKeyXml))
            {
                return CreateResult(false, "invalid_signature", cleanSaveHash, cleanDeviceHash, expiresAtStr, licenseId, tier);
            }

            if (DateTime.UtcNow > expiresUtc)
            {
                return CreateResult(false, "expired", cleanSaveHash, cleanDeviceHash, expiresAtStr, licenseId, tier);
            }

            if (!string.Equals(licSaveHash, cleanSaveHash, StringComparison.OrdinalIgnoreCase))
            {
                return CreateResult(false, "uuid_mismatch", cleanSaveHash, cleanDeviceHash, expiresAtStr, licenseId, tier);
            }

            if (!string.IsNullOrEmpty(licDeviceHash) &&
                !string.Equals(licDeviceHash, cleanDeviceHash, StringComparison.OrdinalIgnoreCase))
            {
                return CreateResult(false, "device_mismatch", cleanSaveHash, cleanDeviceHash, expiresAtStr, licenseId, tier);
            }

            if (IsLicenseRevoked(licenseId, licSaveHash, revokedEntries))
            {
                return CreateResult(false, "revoked", cleanSaveHash, cleanDeviceHash, expiresAtStr, licenseId, tier);
            }

            return CreateResult(true, "valid", cleanSaveHash, cleanDeviceHash, expiresAtStr, licenseId, tier);
        }

        private static bool VerifyRsaSha256(string canonicalPayload, string signatureBase64, string publicKeyXml)
        {
            if (string.IsNullOrEmpty(publicKeyXml) || string.IsNullOrEmpty(signatureBase64))
            {
                return false;
            }

            try
            {
                byte[] data = Encoding.UTF8.GetBytes(canonicalPayload);
                byte[] signature = Convert.FromBase64String(signatureBase64);
                using (RSACryptoServiceProvider rsa = new RSACryptoServiceProvider())
                {
                    rsa.PersistKeyInCsp = false;
                    rsa.FromXmlString(publicKeyXml);
                    return rsa.VerifyData(data, CryptoConfig.MapNameToOID("SHA256"), signature);
                }
            }
            catch
            {
                return false;
            }
        }

        private static string ReadString(Dictionary<string, object> dict, string key)
        {
            object val;
            if (dict.TryGetValue(key, out val) && val != null)
            {
                return Convert.ToString(val).Trim();
            }
            return string.Empty;
        }

        private static LicenseValidationResult CreateResult(
            bool isValid,
            string statusCode,
            string saveUuidHash,
            string deviceHash,
            string expiresAt,
            string licenseId,
            string tier)
        {
            LicenseValidationResult res = new LicenseValidationResult();
            res.IsValid = isValid;
            res.StatusCode = statusCode;
            res.SaveUuidHash = saveUuidHash ?? string.Empty;
            res.DeviceHash = deviceHash ?? string.Empty;
            res.ExpiresAt = expiresAt ?? string.Empty;
            res.LicenseId = licenseId ?? string.Empty;
            res.Tier = tier ?? string.Empty;
            return res;
        }

        private static RevokedListResult CreateRevokedResult(
            bool isValid,
            string statusCode,
            string updatedAt,
            DateTime updatedAtUtc,
            List<RevokedEntry> entries)
        {
            RevokedListResult res = new RevokedListResult();
            res.IsValid = isValid;
            res.StatusCode = statusCode;
            res.UpdatedAt = updatedAt ?? string.Empty;
            res.UpdatedAtUtc = updatedAtUtc;
            res.Entries = entries ?? new List<RevokedEntry>();
            return res;
        }
    }
}
