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
        private const string PayloadPrefix = "RAGNAIDLE-LIC-V1";
        private const string RequiredAlg = "RS256";

        // Public RSA-2048 key (XML format) used exclusively for offline license signature verification.
        // Replace with your production issuer public key before distributing paid licenses.
        // NEVER store or commit any private key in this repository.
        private const string EmbeddedPublicKeyXml =
            "<RSAKeyValue><Modulus>tQj+HSV14PNFlTw7UqzxYNSx/mask60qnTuyxI+56U/LbWvTG3dTUNpPqCpl7VMvellVs81HvsCoCaLdauVDnBLIa6gg4ER5HbOZveTfLuX6SG0h86lEMY7zkGSH8fhIjTriQ2gjiNYEs+aj3a8H539ZBSb0ijiWwlgthe7R1SYMCABv+1s1djFnThIMBDvuS9hbP3UApJgGK0pdlOxmn5y1AKV98GB+G9BYUADMC6S1nhKaqFi3cSt4lp8zYOwoj2PW+K5ouyX/pABLPRmNCxkGzo6h0DLaJqqaFvdom/o/OKcH+IQDEtPFrc50HNevLdXxf1N5Ke0RgUzlvfmMbQ==</Modulus><Exponent>AQAB</Exponent></RSAKeyValue>";

        private static readonly Regex Sha256HexRegex =
            new Regex("^[0-9a-fA-F]{64}$", RegexOptions.Compiled);

        public static string GetLicenseFilePath(string profile)
        {
            return Path.Combine(ProfileManager.GetProfileDataDir(profile), LicenseFileName);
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

        public static LicenseValidationResult ValidateProfileLicense(string profile, string currentSaveUuidHash)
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

            return ValidateLicenseJson(rawJson, cleanSaveHash, deviceHash, EmbeddedPublicKeyXml);
        }

        public static LicenseValidationResult ValidateLicenseJson(
            string rawJson,
            string currentSaveUuidHash,
            string currentDeviceHash,
            string publicKeyXml)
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
    }
}
