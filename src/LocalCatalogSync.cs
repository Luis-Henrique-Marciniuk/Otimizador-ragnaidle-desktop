using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace RagnaIdleDesktop
{
    public sealed class LocalCatalogValidationResult
    {
        public bool IsValid { get; set; }
        public string Reason { get; set; }
        public string FilePath { get; set; }
        public string RawJson { get; set; }
        public int MonstersCount { get; set; }
        public int ItemsCount { get; set; }
        public int CardsCount { get; set; }
        public int SkillsCount { get; set; }
        public int GemRangesCount { get; set; }

        public LocalCatalogValidationResult()
        {
            Reason = string.Empty;
            FilePath = string.Empty;
            RawJson = string.Empty;
        }
    }

    public static class LocalCatalogSync
    {
        private const int MaxCatalogJsonLength = 32 * 1024 * 1024;
        private const long MaxLogBytes = 64 * 1024;
        private const string LogFileName = "catalog-sync.log";

        public static LocalCatalogValidationResult TryLoadAndValidate(string appDir)
        {
            LocalCatalogValidationResult res = new LocalCatalogValidationResult();
            string resolvedPath = FindCandidateCatalogPath(appDir);
            if (string.IsNullOrEmpty(resolvedPath))
            {
                res.IsValid = false;
                res.Reason = "catalog_file_missing";
                return res;
            }

            res.FilePath = resolvedPath;
            string raw;
            try
            {
                raw = File.ReadAllText(resolvedPath, Encoding.UTF8);
            }
            catch
            {
                res.IsValid = false;
                res.Reason = "catalog_read_error";
                return res;
            }

            if (raw.Length > 0 && raw[0] == '\uFEFF')
            {
                raw = raw.Substring(1);
            }

            if (string.IsNullOrWhiteSpace(raw))
            {
                res.IsValid = false;
                res.Reason = "catalog_file_empty";
                return res;
            }

            Dictionary<string, object> root;
            try
            {
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = MaxCatalogJsonLength;
                root = ser.Deserialize<Dictionary<string, object>>(raw);
            }
            catch
            {
                res.IsValid = false;
                res.Reason = "catalog_json_malformed";
                return res;
            }

            if (root == null)
            {
                res.IsValid = false;
                res.Reason = "catalog_json_malformed";
                return res;
            }

            Dictionary<string, object> report = GetDict(root, "report");
            if (report != null)
            {
                ArrayList truncated = GetArray(report, "truncatedFiles");
                if (truncated != null && truncated.Count > 0)
                {
                    res.IsValid = false;
                    res.Reason = "catalog_truncated_files";
                    return res;
                }
            }

            Dictionary<string, object> status = GetDict(root, "status");
            if (status != null)
            {
                object partialObj;
                if (status.TryGetValue("partialSimulation", out partialObj) && partialObj is bool && (bool)partialObj)
                {
                    res.IsValid = false;
                    res.Reason = "catalog_partial_simulation";
                    return res;
                }
            }

            Dictionary<string, object> domains = GetDict(root, "domains") ?? root;
            res.MonstersCount = ExtractDomainCount(domains, "monsters");
            res.ItemsCount = ExtractDomainCount(domains, "items");
            res.CardsCount = ExtractDomainCount(domains, "cards");
            res.SkillsCount = ExtractDomainCount(domains, "skills");
            res.GemRangesCount = ExtractDomainCount(domains, "gemRanges");

            if (res.MonstersCount < 1 || res.ItemsCount < 1 || res.CardsCount < 1)
            {
                res.IsValid = false;
                res.Reason = "catalog_minimum_counts_unmet";
                return res;
            }

            res.IsValid = true;
            res.Reason = "ok";
            res.RawJson = raw;
            return res;
        }

        public static void WriteHostCatalogLog(string profileName, LocalCatalogValidationResult result, bool sentToPage)
        {
            try
            {
                string dir = ProfileManager.GetProfileDataDir(profileName);
                if (!Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }

                string logPath = Path.Combine(dir, LogFileName);
                if (File.Exists(logPath))
                {
                    FileInfo fi = new FileInfo(logPath);
                    if (fi.Length > MaxLogBytes)
                    {
                        File.WriteAllText(logPath, string.Empty, new UTF8Encoding(false));
                    }
                }

                string reason = result != null && !string.IsNullOrEmpty(result.Reason) ? result.Reason : "unknown";
                string fileName = result != null && !string.IsNullOrEmpty(result.FilePath)
                    ? Path.GetFileName(result.FilePath)
                    : "-";
                int m = result != null ? result.MonstersCount : 0;
                int it = result != null ? result.ItemsCount : 0;
                int c = result != null ? result.CardsCount : 0;
                int s = result != null ? result.SkillsCount : 0;
                int g = result != null ? result.GemRangesCount : 0;

                string line = string.Format(
                    "[{0}] sent={1} reason={2} counts=({3},{4},{5},{6},{7}) path={8}\r\n",
                    DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ"),
                    sentToPage ? "true" : "false",
                    reason,
                    m, it, c, s, g,
                    fileName);

                File.AppendAllText(logPath, line, new UTF8Encoding(false));
            }
            catch
            {
            }
        }

        private static string FindCandidateCatalogPath(string appDir)
        {
            if (string.IsNullOrEmpty(appDir))
            {
                return string.Empty;
            }

            string[] candidates = new string[]
            {
                SafeGetFullPath(Path.Combine(appDir, "..", "src", "catalog", "normalized-catalog.json")),
                Path.Combine(appDir, "src", "catalog", "normalized-catalog.json"),
                Path.Combine(appDir, "normalized-catalog.json")
            };

            for (int i = 0; i < candidates.Length; i++)
            {
                string p = candidates[i];
                if (!string.IsNullOrEmpty(p) && File.Exists(p))
                {
                    return p;
                }
            }

            return string.Empty;
        }

        private static string SafeGetFullPath(string raw)
        {
            try
            {
                return Path.GetFullPath(raw);
            }
            catch
            {
                return string.Empty;
            }
        }

        private static Dictionary<string, object> GetDict(Dictionary<string, object> parent, string key)
        {
            object val;
            if (parent != null && parent.TryGetValue(key, out val))
            {
                return val as Dictionary<string, object>;
            }
            return null;
        }

        private static ArrayList GetArray(Dictionary<string, object> parent, string key)
        {
            object val;
            if (parent != null && parent.TryGetValue(key, out val))
            {
                return val as ArrayList;
            }
            return null;
        }

        private static int ExtractDomainCount(Dictionary<string, object> domains, string domainKey)
        {
            object val;
            if (domains == null || !domains.TryGetValue(domainKey, out val) || val == null)
            {
                return 0;
            }

            ArrayList directList = val as ArrayList;
            if (directList != null)
            {
                return directList.Count;
            }

            Dictionary<string, object> domDict = val as Dictionary<string, object>;
            if (domDict != null)
            {
                object countObj;
                if (domDict.TryGetValue("validCount", out countObj) && countObj != null)
                {
                    int n;
                    if (int.TryParse(Convert.ToString(countObj), out n) && n >= 0)
                    {
                        return n;
                    }
                }

                ArrayList entries = GetArray(domDict, "entries");
                if (entries != null)
                {
                    return entries.Count;
                }
            }

            return 0;
        }
    }
}
