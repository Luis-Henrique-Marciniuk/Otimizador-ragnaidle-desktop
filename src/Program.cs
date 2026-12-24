using System;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace RagnaIdleDesktop
{
    public static class Program
    {
        public static string ParseProfileArg(string[] args)
        {
            if (args == null || args.Length == 0)
            {
                return "default";
            }

            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i] ?? string.Empty;
                if ((string.Equals(a, "--profile", StringComparison.OrdinalIgnoreCase) ||
                     string.Equals(a, "--account", StringComparison.OrdinalIgnoreCase)) &&
                    i + 1 < args.Length)
                {
                    return SanitizeProfileName(args[i + 1]);
                }

                if (a.StartsWith("--profile=", StringComparison.OrdinalIgnoreCase))
                {
                    return SanitizeProfileName(a.Substring("--profile=".Length));
                }

                if (a.StartsWith("--account=", StringComparison.OrdinalIgnoreCase))
                {
                    return SanitizeProfileName(a.Substring("--account=".Length));
                }
            }

            return "default";
        }

        public static string SanitizeProfileName(string raw)
        {
            if (string.IsNullOrEmpty(raw))
            {
                return "default";
            }

            string trimmed = raw.Trim();
            StringBuilder sb = new StringBuilder(trimmed.Length);
            for (int i = 0; i < trimmed.Length && sb.Length < 32; i++)
            {
                char c = trimmed[i];
                if ((c >= 'a' && c <= 'z') ||
                    (c >= 'A' && c <= 'Z') ||
                    (c >= '0' && c <= '9') ||
                    c == '_' || c == '-')
                {
                    sb.Append(c);
                }
                else if (c == ' ')
                {
                    sb.Append('-');
                }
            }

            string clean = sb.ToString().Trim('-', '_');
            return string.IsNullOrEmpty(clean) ? "default" : clean;
        }

        [STAThread]
        private static void Main(string[] args)
        {
            string profile = ParseProfileArg(args);
            string mutexName = ProfileManager.GetMutexName(profile);
            bool createdNew;
            Mutex profileMutex = null;

            try
            {
                profileMutex = new Mutex(true, mutexName, out createdNew);
                if (!createdNew)
                {
                    ProfileManager.SignalActivateProfile(profile);
                    return;
                }

                ProfileManager.EnsureProfileSaved(profile);

                ServicePointManager.SecurityProtocol =
                    ServicePointManager.SecurityProtocol | SecurityProtocolType.Tls12;

                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
                Application.ThreadException += OnThreadException;
                AppDomain.CurrentDomain.UnhandledException += OnUnhandledException;

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new MainForm(profile));
            }
            catch (Exception ex)
            {
                ShowFatalError("Erro ao iniciar o aplicativo (" + profile + ")", ex);
            }
            finally
            {
                if (profileMutex != null)
                {
                    try
                    {
                        profileMutex.Dispose();
                    }
                    catch
                    {
                    }
                }
            }
        }

        private static void OnThreadException(object sender, ThreadExceptionEventArgs e)
        {
            ShowFatalError("Erro inesperado na interface", e.Exception);
        }

        private static void OnUnhandledException(object sender, UnhandledExceptionEventArgs e)
        {
            Exception ex = e.ExceptionObject as Exception;
            if (ex != null)
            {
                ShowFatalError("Erro fatal nao tratado", ex);
            }
            else
            {
                MessageBox.Show(
                    "Ocorreu um erro fatal inesperado: " + Convert.ToString(e.ExceptionObject),
                    "RagnaIdle Desktop - Erro",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
            }
        }

        private static void ShowFatalError(string title, Exception ex)
        {
            string details = ex != null ? ex.Message : "Erro desconhecido.";
            MessageBox.Show(
                title + ":\r\n\r\n" + details,
                "RagnaIdle Desktop - Erro",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }
}
