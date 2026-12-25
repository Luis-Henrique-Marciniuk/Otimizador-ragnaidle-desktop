using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace RagnaIdleDesktop
{
    public static class ProfileConfigStore
    {
        private const int CurrentSchemaVersion = 1;
        private const int MaxCalibrationSamples = 30;
        private const string ConfigFileName = "profile-config.json";

        private static readonly HashSet<string> AllowedPatchKeys = new HashSet<string>(StringComparer.Ordinal)
        {
            "lang",
            "autoUpdate",
            "allowAutoApply",
            "manualChecklistMode",
            "preset",
            "mode",
            "target",
            "abyssMap",
            "abyssDifficulty",
            "minRefineProtect",
            "roleLocks",
            "balanceOverrides",
            "schemaFingerprint",
            "calibration"
        };

        private static readonly HashSet<string> AllowedPresets = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "dps",
            "farm",
            "balanced"
        };

        private static readonly HashSet<string> AllowedModes = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "torre",
            "wb",
            "wb_freya",
            "wb_morroc",
            "guild_boss",
            "covil",
            "abismo"
        };

        private static readonly HashSet<string> AllowedRoles = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "tank",
            "support",
            "dps"
        };

        private static readonly HashSet<string> AllowedAbyssMaps = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "magma_3",
            "varmundt_1",
            "rudus_3",
            "verus_3"
        };

        private static readonly HashSet<string> AllowedAbyssDifficulties = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "normal",
            "pesadelo",
            "abismo"
        };

        public static string GetConfigFilePath(string profile)
        {
            return Path.Combine(ProfileManager.GetProfileDataDir(profile), ConfigFileName);
        }

        private static string GetConfigMutexName(string profile)
        {
            string safe = Program.SanitizeProfileName(profile);
            return "Local\\RagnaIdleDesktop_Config_" + safe.ToLowerInvariant();
        }

        public static Dictionary<string, object> LoadConfig(string profile)
        {
            string safe = Program.SanitizeProfileName(profile);
            return WithProfileLock(safe, delegate
            {
                return LoadConfigUnlocked(safe);
            });
        }

        public static string LoadConfigJson(string profile)
        {
            Dictionary<string, object> cfg = LoadConfig(profile);
            JavaScriptSerializer json = CreateSerializer();
            return json.Serialize(cfg);
        }

        public static string MergePatchJson(string profile, Dictionary<string, object> patch)
        {
            string safe = Program.SanitizeProfileName(profile);
            return WithProfileLock(safe, delegate
            {
                Dictionary<string, object> cfg = LoadConfigUnlocked(safe);
                bool changed = false;

                if (patch != null)
                {
                    foreach (KeyValuePair<string, object> kv in patch)
                    {
                        if (!AllowedPatchKeys.Contains(kv.Key))
                        {
                            continue;
                        }

                        if (ApplyField(cfg, kv.Key, kv.Value))
                        {
                            changed = true;
                        }
                    }
                }

                if (changed)
                {
                    int rev = ReadInt(cfg, "revision", 1);
                    cfg["revision"] = rev + 1;
                    cfg["updatedAt"] = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ");
                    cfg["profileId"] = safe;
                    cfg["schemaVersion"] = CurrentSchemaVersion;
                    SaveConfigUnlocked(safe, cfg);
                }

                return CreateSerializer().Serialize(cfg);
            });
        }

        public static string GetString(string profile, string key, string fallback)
        {
            Dictionary<string, object> cfg = LoadConfig(profile);
            object val;
            if (cfg.TryGetValue(key, out val) && val != null)
            {
                string s = Convert.ToString(val).Trim();
                if (!string.IsNullOrEmpty(s))
                {
                    return s;
                }
            }
            return fallback;
        }

        public static void SetString(string profile, string key, string value)
        {
            Dictionary<string, object> patch = new Dictionary<string, object>(StringComparer.Ordinal);
            patch[key] = value;
            MergePatchJson(profile, patch);
        }

        public static bool GetBool(string profile, string key, bool fallback)
        {
            Dictionary<string, object> cfg = LoadConfig(profile);
            object val;
            if (cfg.TryGetValue(key, out val) && val != null)
            {
                bool parsed;
                if (val is bool)
                {
                    return (bool)val;
                }
                if (bool.TryParse(Convert.ToString(val), out parsed))
                {
                    return parsed;
                }
            }
            return fallback;
        }

        public static void SetBool(string profile, string key, bool value)
        {
            Dictionary<string, object> patch = new Dictionary<string, object>(StringComparer.Ordinal);
            patch[key] = value;
            MergePatchJson(profile, patch);
        }

        private static bool ApplyField(Dictionary<string, object> cfg, string key, object value)
        {
            if (string.Equals(key, "lang", StringComparison.Ordinal))
            {
                string raw = value != null ? Convert.ToString(value) : string.Empty;
                cfg["lang"] = I18n.Normalize(raw);
                return true;
            }
            if (string.Equals(key, "autoUpdate", StringComparison.Ordinal))
            {
                bool b = true;
                if (value is bool)
                {
                    b = (bool)value;
                }
                else if (value != null)
                {
                    bool.TryParse(Convert.ToString(value), out b);
                }
                cfg["autoUpdate"] = b;
                return true;
            }
            if (string.Equals(key, "allowAutoApply", StringComparison.Ordinal))
            {
                bool b = false;
                if (value is bool)
                {
                    b = (bool)value;
                }
                else if (value != null)
                {
                    bool.TryParse(Convert.ToString(value), out b);
                }
                cfg["allowAutoApply"] = b;
                if (b)
                {
                    cfg["manualChecklistMode"] = false;
                }
                return true;
            }
            if (string.Equals(key, "manualChecklistMode", StringComparison.Ordinal))
            {
                bool b = false;
                if (value is bool)
                {
                    b = (bool)value;
                }
                else if (value != null)
                {
                    bool.TryParse(Convert.ToString(value), out b);
                }
                cfg["manualChecklistMode"] = b;
                if (b)
                {
                    cfg["allowAutoApply"] = false;
                }
                return true;
            }
            if (string.Equals(key, "preset", StringComparison.Ordinal))
            {
                string p = (value != null ? Convert.ToString(value) : string.Empty).Trim().ToLowerInvariant();
                if (!AllowedPresets.Contains(p))
                {
                    p = "balanced";
                }
                cfg["preset"] = p;
                return true;
            }
            if (string.Equals(key, "mode", StringComparison.Ordinal))
            {
                string m = (value != null ? Convert.ToString(value) : string.Empty).Trim().ToLowerInvariant();
                if (!AllowedModes.Contains(m))
                {
                    m = "covil";
                }
                cfg["mode"] = m;
                return true;
            }
            if (string.Equals(key, "target", StringComparison.Ordinal))
            {
                string t = (value != null ? Convert.ToString(value) : "1").Trim();
                if (t.Length > 64)
                {
                    t = t.Substring(0, 64);
                }
                cfg["target"] = string.IsNullOrEmpty(t) ? "1" : t;
                return true;
            }
            if (string.Equals(key, "abyssMap", StringComparison.Ordinal))
            {
                string am = (value != null ? Convert.ToString(value) : string.Empty).Trim().ToLowerInvariant();
                if (!AllowedAbyssMaps.Contains(am))
                {
                    am = "magma_3";
                }
                cfg["abyssMap"] = am;
                return true;
            }
            if (string.Equals(key, "abyssDifficulty", StringComparison.Ordinal))
            {
                string ad = (value != null ? Convert.ToString(value) : string.Empty).Trim().ToLowerInvariant();
                if (!AllowedAbyssDifficulties.Contains(ad))
                {
                    ad = "abismo";
                }
                cfg["abyssDifficulty"] = ad;
                return true;
            }
            if (string.Equals(key, "minRefineProtect", StringComparison.Ordinal))
            {
                int n = 7;
                if (value != null)
                {
                    int.TryParse(Convert.ToString(value), out n);
                }
                if (n < 0) n = 0;
                if (n > 20) n = 20;
                cfg["minRefineProtect"] = n;
                return true;
            }
            if (string.Equals(key, "roleLocks", StringComparison.Ordinal))
            {
                Dictionary<string, object> incoming = value as Dictionary<string, object>;
                Dictionary<string, object> clean = new Dictionary<string, object>(StringComparer.Ordinal);
                if (incoming != null)
                {
                    int count = 0;
                    foreach (KeyValuePair<string, object> kv in incoming)
                    {
                        if (count >= 64) break;
                        string heroId = (kv.Key ?? string.Empty).Trim();
                        string role = (kv.Value != null ? Convert.ToString(kv.Value) : string.Empty).Trim().ToLowerInvariant();
                        if (string.IsNullOrEmpty(heroId) || heroId.Length > 64) continue;
                        if (AllowedRoles.Contains(role))
                        {
                            clean[heroId] = role;
                            count++;
                        }
                    }
                }
                cfg["roleLocks"] = clean;
                return true;
            }
            if (string.Equals(key, "balanceOverrides", StringComparison.Ordinal))
            {
                Dictionary<string, object> incoming = value as Dictionary<string, object>;
                cfg["balanceOverrides"] = incoming != null ? incoming : new Dictionary<string, object>(StringComparer.Ordinal);
                return true;
            }
            if (string.Equals(key, "schemaFingerprint", StringComparison.Ordinal))
            {
                Dictionary<string, object> incoming = value as Dictionary<string, object>;
                Dictionary<string, object> clean = new Dictionary<string, object>(StringComparer.Ordinal);
                if (incoming != null)
                {
                    int count = 0;
                    foreach (KeyValuePair<string, object> kv in incoming)
                    {
                        if (count >= 400) break;
                        string path = (kv.Key ?? string.Empty).Trim();
                        string typeTag = (kv.Value != null ? Convert.ToString(kv.Value) : string.Empty).Trim();
                        if (string.IsNullOrEmpty(path) || path.Length > 120 || typeTag.Length > 32) continue;
                        clean[path] = typeTag;
                        count++;
                    }
                }
                cfg["schemaFingerprint"] = clean;
                return true;
            }
            if (string.Equals(key, "calibration", StringComparison.Ordinal))
            {
                Dictionary<string, object> incoming = value as Dictionary<string, object>;
                Dictionary<string, object> cleanCal = new Dictionary<string, object>(StringComparer.Ordinal);
                List<object> boundedSamples = new List<object>();

                if (incoming != null)
                {
                    object samplesObj;
                    if (incoming.TryGetValue("samples", out samplesObj) && samplesObj is System.Collections.IEnumerable && !(samplesObj is string))
                    {
                        List<object> all = new List<object>();
                        foreach (object item in (System.Collections.IEnumerable)samplesObj)
                        {
                            if (item is Dictionary<string, object>)
                            {
                                all.Add(item);
                            }
                        }
                        int start = all.Count > MaxCalibrationSamples ? (all.Count - MaxCalibrationSamples) : 0;
                        for (int i = start; i < all.Count; i++)
                        {
                            boundedSamples.Add(all[i]);
                        }
                    }
                }

                cleanCal["samples"] = boundedSamples;
                cfg["calibration"] = cleanCal;
                return true;
            }

            return false;
        }

        private static Dictionary<string, object> CreateDefaultConfig(string profile)
        {
            Dictionary<string, object> cfg = new Dictionary<string, object>(StringComparer.Ordinal);
            cfg["schemaVersion"] = CurrentSchemaVersion;
            cfg["profileId"] = profile;
            cfg["revision"] = 1;
            cfg["updatedAt"] = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ");
            cfg["lang"] = I18n.LangPtBr;
            cfg["autoUpdate"] = true;
            cfg["allowAutoApply"] = false;
            cfg["manualChecklistMode"] = false;
            cfg["preset"] = "balanced";
            cfg["mode"] = "covil";
            cfg["target"] = "1";
            cfg["abyssMap"] = "magma_3";
            cfg["abyssDifficulty"] = "abismo";
            cfg["minRefineProtect"] = 7;
            cfg["roleLocks"] = new Dictionary<string, object>(StringComparer.Ordinal);
            cfg["balanceOverrides"] = new Dictionary<string, object>(StringComparer.Ordinal);
            cfg["schemaFingerprint"] = new Dictionary<string, object>(StringComparer.Ordinal);

            Dictionary<string, object> cal = new Dictionary<string, object>(StringComparer.Ordinal);
            cal["samples"] = new List<object>();
            cfg["calibration"] = cal;
            return cfg;
        }

        private static Dictionary<string, object> LoadConfigUnlocked(string safeProfile)
        {
            string path = GetConfigFilePath(safeProfile);
            Dictionary<string, object> defaults = CreateDefaultConfig(safeProfile);

            if (!File.Exists(path))
            {
                MigrateLegacyFiles(safeProfile, defaults);
                SaveConfigUnlocked(safeProfile, defaults);
                return defaults;
            }

            try
            {
                string raw = File.ReadAllText(path, Encoding.UTF8);
                JavaScriptSerializer json = CreateSerializer();
                Dictionary<string, object> loaded = json.Deserialize<Dictionary<string, object>>(raw);
                if (loaded == null)
                {
                    return defaults;
                }

                foreach (KeyValuePair<string, object> kv in defaults)
                {
                    if (!loaded.ContainsKey(kv.Key) || loaded[kv.Key] == null)
                    {
                        loaded[kv.Key] = kv.Value;
                    }
                }
                loaded["schemaVersion"] = CurrentSchemaVersion;
                loaded["profileId"] = safeProfile;
                if (ReadInt(loaded, "revision", 0) < 1)
                {
                    loaded["revision"] = 1;
                }
                return loaded;
            }
            catch
            {
                return defaults;
            }
        }

        private static void MigrateLegacyFiles(string safeProfile, Dictionary<string, object> cfg)
        {
            string dataDir = ProfileManager.GetProfileDataDir(safeProfile);
            try
            {
                string legacyLang = Path.Combine(dataDir, "lang.txt");
                if (File.Exists(legacyLang))
                {
                    string raw = File.ReadAllText(legacyLang, Encoding.UTF8).Trim();
                    cfg["lang"] = I18n.Normalize(raw);
                }
            }
            catch
            {
            }

            try
            {
                string legacyAutoUpd = Path.Combine(dataDir, "auto-update.txt");
                if (File.Exists(legacyAutoUpd))
                {
                    string raw = File.ReadAllText(legacyAutoUpd, Encoding.UTF8).Trim();
                    if (string.Equals(raw, "0", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(raw, "false", StringComparison.OrdinalIgnoreCase))
                    {
                        cfg["autoUpdate"] = false;
                    }
                    else
                    {
                        cfg["autoUpdate"] = true;
                    }
                }
            }
            catch
            {
            }
        }

        private static void SaveConfigUnlocked(string safeProfile, Dictionary<string, object> cfg)
        {
            try
            {
                string dir = ProfileManager.GetProfileDataDir(safeProfile);
                if (!Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }

                string path = GetConfigFilePath(safeProfile);
                string tmpPath = path + ".tmp";
                string content = CreateSerializer().Serialize(cfg);
                File.WriteAllText(tmpPath, content, new UTF8Encoding(false));
                File.Copy(tmpPath, path, true);
                if (File.Exists(tmpPath))
                {
                    File.Delete(tmpPath);
                }
            }
            catch
            {
            }
        }

        private static JavaScriptSerializer CreateSerializer()
        {
            JavaScriptSerializer serializer = new JavaScriptSerializer();
            serializer.MaxJsonLength = 2 * 1024 * 1024;
            return serializer;
        }

        private static int ReadInt(Dictionary<string, object> dict, string key, int fallback)
        {
            object val;
            if (dict.TryGetValue(key, out val) && val != null)
            {
                int n;
                if (int.TryParse(Convert.ToString(val), out n))
                {
                    return n;
                }
            }
            return fallback;
        }

        private static T WithProfileLock<T>(string safeProfile, Func<T> action)
        {
            Mutex mutex = null;
            bool acquired = false;
            try
            {
                mutex = new Mutex(false, GetConfigMutexName(safeProfile));
                try
                {
                    acquired = mutex.WaitOne(2000);
                }
                catch (AbandonedMutexException)
                {
                    acquired = true;
                }
                return action();
            }
            catch
            {
                return action();
            }
            finally
            {
                if (mutex != null)
                {
                    if (acquired)
                    {
                        try { mutex.ReleaseMutex(); } catch { }
                    }
                    try { mutex.Dispose(); } catch { }
                }
            }
        }
    }
}
