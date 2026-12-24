using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace RagnaIdleDesktop
{
    public static class ProfileManager
    {
        private const string RegistryMutexName = "Local\\RagnaIdleDesktop_ProfilesRegistry";

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        private static extern uint RegisterWindowMessage(string lpString);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        private sealed class ProfilesFile
        {
            public List<string> profiles { get; set; }
        }

        public static string GetRootDir()
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                ".ragnaidle-desktop");
        }

        public static string GetProfilesFilePath()
        {
            return Path.Combine(GetRootDir(), "profiles.json");
        }

        public static string GetProfileDataDir(string profile)
        {
            string safe = Program.SanitizeProfileName(profile);
            return Path.Combine(GetRootDir(), "profiles", safe);
        }

        public static string GetProfileWebViewDir(string profile)
        {
            return Path.Combine(GetProfileDataDir(profile), "webview2");
        }

        public static string GetMutexName(string profile)
        {
            string safe = Program.SanitizeProfileName(profile);
            return "Local\\RagnaIdleDesktop_Profile_" + safe.ToLowerInvariant();
        }

        public static uint GetActivateMessageId(string profile)
        {
            string safe = Program.SanitizeProfileName(profile);
            return RegisterWindowMessage("RagnaIdleDesktop_Activate_" + safe.ToLowerInvariant());
        }

        public static void SignalActivateProfile(string profile)
        {
            try
            {
                uint msgId = GetActivateMessageId(profile);
                if (msgId != 0)
                {
                    PostMessage((IntPtr)0xFFFF, msgId, IntPtr.Zero, IntPtr.Zero);
                }
            }
            catch
            {
            }
        }

        public static bool IsProfileRunning(string profile)
        {
            string name = GetMutexName(profile);
            Mutex existing = null;
            try
            {
                if (Mutex.TryOpenExisting(name, out existing))
                {
                    return true;
                }
                return false;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (existing != null)
                {
                    try { existing.Dispose(); } catch { }
                }
            }
        }

        public static List<string> LoadProfiles()
        {
            return WithRegistryLock(delegate
            {
                return LoadProfilesUnlocked();
            });
        }

        public static List<string> EnsureProfileSaved(string profile)
        {
            string safe = Program.SanitizeProfileName(profile);
            return WithRegistryLock(delegate
            {
                List<string> list = LoadProfilesUnlocked();
                bool exists = false;
                for (int i = 0; i < list.Count; i++)
                {
                    if (string.Equals(list[i], safe, StringComparison.OrdinalIgnoreCase))
                    {
                        exists = true;
                        break;
                    }
                }
                if (!exists)
                {
                    list.Add(safe);
                    list.Sort(StringComparer.OrdinalIgnoreCase);
                    SaveProfilesUnlocked(list);
                }
                return list;
            });
        }

        public static bool RemoveProfile(string profile)
        {
            string safe = Program.SanitizeProfileName(profile);
            if (string.Equals(safe, "default", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            bool removed = false;
            WithRegistryLock(delegate
            {
                List<string> list = LoadProfilesUnlocked();
                for (int i = list.Count - 1; i >= 0; i--)
                {
                    if (string.Equals(list[i], safe, StringComparison.OrdinalIgnoreCase))
                    {
                        list.RemoveAt(i);
                        removed = true;
                    }
                }
                if (removed)
                {
                    SaveProfilesUnlocked(list);
                }
                return list;
            });
            return removed;
        }

        public static bool LaunchOrFocusProfile(string profile, string exePath, string workDir)
        {
            string safe = Program.SanitizeProfileName(profile);
            EnsureProfileSaved(safe);

            if (IsProfileRunning(safe))
            {
                SignalActivateProfile(safe);
                return false;
            }

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = exePath;
            psi.Arguments = "--profile " + safe;
            psi.WorkingDirectory = workDir;
            psi.UseShellExecute = false;
            Process.Start(psi);
            return true;
        }

        private static List<string> WithRegistryLock(Func<List<string>> action)
        {
            Mutex mutex = null;
            bool acquired = false;
            try
            {
                mutex = new Mutex(false, RegistryMutexName);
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

        private static List<string> LoadProfilesUnlocked()
        {
            HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            List<string> result = new List<string>();
            seen.Add("default");
            result.Add("default");

            try
            {
                string path = GetProfilesFilePath();
                if (File.Exists(path))
                {
                    string raw = File.ReadAllText(path, Encoding.UTF8);
                    JavaScriptSerializer json = new JavaScriptSerializer();
                    ProfilesFile data = json.Deserialize<ProfilesFile>(raw);
                    if (data != null && data.profiles != null)
                    {
                        for (int i = 0; i < data.profiles.Count; i++)
                        {
                            string safe = Program.SanitizeProfileName(data.profiles[i]);
                            if (seen.Add(safe))
                            {
                                result.Add(safe);
                            }
                        }
                    }
                }
            }
            catch
            {
            }

            result.Sort(StringComparer.OrdinalIgnoreCase);
            return result;
        }

        private static void SaveProfilesUnlocked(List<string> list)
        {
            try
            {
                string root = GetRootDir();
                if (!Directory.Exists(root))
                {
                    Directory.CreateDirectory(root);
                }

                string path = GetProfilesFilePath();
                string tmpPath = path + ".tmp";
                ProfilesFile data = new ProfilesFile();
                data.profiles = list;

                JavaScriptSerializer json = new JavaScriptSerializer();
                string content = json.Serialize(data);
                File.WriteAllText(tmpPath, content, new UTF8Encoding(false));
                File.Copy(tmpPath, path, true);
                TryDelete(tmpPath);
            }
            catch
            {
            }
        }

        private static void TryDelete(string path)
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
    }
}
