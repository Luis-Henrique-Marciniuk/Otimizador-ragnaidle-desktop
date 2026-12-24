using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace RagnaIdleDesktop
{
    public sealed class AccountTabPage : Panel
    {
        private const string GameUrl = "https://www.ragnaidle.com.br/play";
        private const string GameOrigin = "https://www.ragnaidle.com.br";
        private const string ScriptFileName = "optimizer.user.js";

        private static readonly Color ColBarBg = Color.FromArgb(44, 34, 20);
        private static readonly Color ColBarBorder = Color.FromArgb(230, 184, 76);
        private static readonly Color ColBarText = Color.FromArgb(252, 234, 184);
        private static readonly Color ColBtnGold = Color.FromArgb(230, 184, 76);
        private static readonly Color ColBtnDark = Color.FromArgb(27, 35, 64);
        private static readonly Color ColMidnight = Color.FromArgb(18, 22, 41);
        private static readonly Color ColCream = Color.FromArgb(244, 239, 226);

        private readonly string _profileName;
        private readonly string _dataDir;
        private readonly string _webViewDir;
        private readonly bool _isPrimary;
        private readonly WebView2 _webView;
        private readonly Panel _licenseBanner;
        private readonly Label _licenseLabel;
        private readonly FlowLayoutPanel _licenseActions;
        private readonly Button _copyIdBtn;
        private readonly Button _revalidateBtn;
        private readonly Button _importLicenseBtn;
        private readonly Button _openProfileDirBtn;
        private readonly JavaScriptSerializer _json;

        private FileSystemWatcher _licenseWatcher;
        private Mutex _secondaryMutex;
        private bool _ownsSecondaryMutex;
        private bool _suppressLicenseWatcher;
        private bool _licenseCheckBusy;
        private string _appDir;
        private string _probeScriptId;
        private string _registeredScriptId;
        private string _lastLoadedScriptSha;
        private string _lastLoadedScriptVersion;
        private string _currentSaveUuidHash;
        private LicenseValidationResult _licenseResult;
        private string _lang;
        private bool _initialized;
        private bool _optimizerInjected;
        private bool _assistantModeOn;
        private bool _approvalRunning;
        private int _pendingCount;
        private string _pendingSummary;
        private TrayState _baseTrayState;
        private string _lastApprovalBalloonSig;
        private string _lastSafetyBalloonSig;

        public event Action<AccountTabPage> StateChanged;
        public event Action<AccountTabPage, string, string, ToolTipIcon> BalloonRequested;
        public event Action<AccountTabPage, string> LanguageChanged;
        public event Action<AccountTabPage, Exception> InitFailed;
        public event Action<AccountTabPage, string> ScriptUpdateActionRequested;
        public event Action<AccountTabPage, string> ExternalUrlRequested;

        public AccountTabPage(string profileName, bool isPrimary)
        {
            _profileName = Program.SanitizeProfileName(profileName);
            _isPrimary = isPrimary;
            _dataDir = ProfileManager.GetProfileDataDir(_profileName);
            _webViewDir = ProfileManager.GetProfileWebViewDir(_profileName);
            _lang = I18n.LoadProfileLang(_profileName);
            _json = new JavaScriptSerializer();
            _json.MaxJsonLength = 2 * 1024 * 1024;
            _baseTrayState = TrayState.Paused;
            _appDir = AppDomain.CurrentDomain.BaseDirectory;
            _lastLoadedScriptSha = string.Empty;
            _lastLoadedScriptVersion = string.Empty;
            _currentSaveUuidHash = string.Empty;
            _pendingSummary = string.Empty;
            _licenseResult = LicenseValidator.ValidateProfileLicense(_profileName, string.Empty);

            Dock = DockStyle.Fill;
            BackColor = ColMidnight;
            Padding = Padding.Empty;

            _licenseBanner = new Panel();
            _licenseBanner.Dock = DockStyle.Top;
            _licenseBanner.Height = 40;
            _licenseBanner.BackColor = ColBarBg;
            _licenseBanner.Padding = new Padding(10, 0, 8, 0);
            _licenseBanner.Visible = true;
            _licenseBanner.Paint += delegate(object s, PaintEventArgs pe)
            {
                using (Pen pen = new Pen(ColBarBorder, 1f))
                {
                    pe.Graphics.DrawLine(pen, 0, _licenseBanner.Height - 1, _licenseBanner.Width, _licenseBanner.Height - 1);
                }
            };

            _licenseActions = new FlowLayoutPanel();
            _licenseActions.Dock = DockStyle.Right;
            _licenseActions.AutoSize = true;
            _licenseActions.AutoSizeMode = AutoSizeMode.GrowAndShrink;
            _licenseActions.WrapContents = false;
            _licenseActions.FlowDirection = FlowDirection.LeftToRight;
            _licenseActions.BackColor = ColBarBg;
            _licenseActions.Padding = new Padding(6, 6, 0, 0);

            _copyIdBtn = new Button();
            _copyIdBtn.AutoSize = true;
            _copyIdBtn.Height = 26;
            _copyIdBtn.FlatStyle = FlatStyle.Flat;
            _copyIdBtn.FlatAppearance.BorderColor = ColBarBorder;
            _copyIdBtn.BackColor = ColBtnGold;
            _copyIdBtn.ForeColor = ColMidnight;
            _copyIdBtn.Font = new Font("Segoe UI", 8.5f, FontStyle.Bold);
            _copyIdBtn.Cursor = Cursors.Hand;
            _copyIdBtn.Margin = new Padding(0, 0, 6, 0);
            _copyIdBtn.Click += OnCopyActivationIdClick;

            _revalidateBtn = new Button();
            _revalidateBtn.AutoSize = true;
            _revalidateBtn.Height = 26;
            _revalidateBtn.FlatStyle = FlatStyle.Flat;
            _revalidateBtn.FlatAppearance.BorderColor = Color.FromArgb(88, 104, 148);
            _revalidateBtn.BackColor = ColBtnDark;
            _revalidateBtn.ForeColor = ColCream;
            _revalidateBtn.Font = new Font("Segoe UI", 8.5f, FontStyle.Regular);
            _revalidateBtn.Cursor = Cursors.Hand;
            _revalidateBtn.Margin = new Padding(0, 0, 6, 0);
            _revalidateBtn.Click += async delegate { await EvaluateLicenseAndSyncAsync(true); };

            _importLicenseBtn = new Button();
            _importLicenseBtn.AutoSize = true;
            _importLicenseBtn.Height = 26;
            _importLicenseBtn.FlatStyle = FlatStyle.Flat;
            _importLicenseBtn.FlatAppearance.BorderColor = Color.FromArgb(88, 104, 148);
            _importLicenseBtn.BackColor = ColBtnDark;
            _importLicenseBtn.ForeColor = ColCream;
            _importLicenseBtn.Font = new Font("Segoe UI", 8.5f, FontStyle.Regular);
            _importLicenseBtn.Cursor = Cursors.Hand;
            _importLicenseBtn.Margin = new Padding(0, 0, 6, 0);
            _importLicenseBtn.Click += OnImportLicenseClick;

            _openProfileDirBtn = new Button();
            _openProfileDirBtn.AutoSize = true;
            _openProfileDirBtn.Height = 26;
            _openProfileDirBtn.FlatStyle = FlatStyle.Flat;
            _openProfileDirBtn.FlatAppearance.BorderColor = Color.FromArgb(88, 104, 148);
            _openProfileDirBtn.BackColor = ColBtnDark;
            _openProfileDirBtn.ForeColor = ColCream;
            _openProfileDirBtn.Font = new Font("Segoe UI", 8.5f, FontStyle.Regular);
            _openProfileDirBtn.Cursor = Cursors.Hand;
            _openProfileDirBtn.Margin = new Padding(0, 0, 2, 0);
            _openProfileDirBtn.Click += OnOpenProfileDirClick;

            _licenseActions.Controls.Add(_copyIdBtn);
            _licenseActions.Controls.Add(_revalidateBtn);
            _licenseActions.Controls.Add(_importLicenseBtn);
            _licenseActions.Controls.Add(_openProfileDirBtn);

            _licenseLabel = new Label();
            _licenseLabel.Dock = DockStyle.Fill;
            _licenseLabel.ForeColor = ColBarText;
            _licenseLabel.Font = new Font("Segoe UI", 8.75f, FontStyle.Bold);
            _licenseLabel.TextAlign = ContentAlignment.MiddleLeft;
            _licenseLabel.AutoEllipsis = true;

            _licenseBanner.Controls.Add(_licenseLabel);
            _licenseBanner.Controls.Add(_licenseActions);

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;

            Controls.Add(_webView);
            Controls.Add(_licenseBanner);
            _webView.BringToFront();

            UpdateLicenseBannerUi();
        }

        public string ProfileName { get { return _profileName; } }
        public string DataDir { get { return _dataDir; } }
        public string WebViewDir { get { return _webViewDir; } }
        public bool IsPrimaryTab { get { return _isPrimary; } }
        public string Language { get { return _lang; } }
        public bool IsInitialized { get { return _initialized; } }
        public bool IsLicenseValid { get { return _licenseResult != null && _licenseResult.IsValid; } }
        public bool AssistantModeOn { get { return _assistantModeOn; } }
        public bool IsApprovalRunning { get { return _approvalRunning; } }
        public int PendingCount { get { return _pendingCount; } }
        public string PendingSummary { get { return _pendingSummary ?? string.Empty; } }
        public TrayState BaseTrayState { get { return _baseTrayState; } }
        public string LastLoadedScriptSha { get { return _lastLoadedScriptSha; } }
        public string LastLoadedScriptVersion { get { return _lastLoadedScriptVersion; } }
        public CoreWebView2 CoreWebView2 { get { return _webView != null ? _webView.CoreWebView2 : null; } }

        public bool TryAcquireSecondaryMutex()
        {
            if (_isPrimary || _ownsSecondaryMutex)
            {
                return true;
            }

            try
            {
                bool createdNew;
                Mutex m = new Mutex(true, ProfileManager.GetMutexName(_profileName), out createdNew);
                if (!createdNew)
                {
                    m.Dispose();
                    return false;
                }
                _secondaryMutex = m;
                _ownsSecondaryMutex = true;
                return true;
            }
            catch
            {
                return false;
            }
        }

        public async Task InitializeAsync(string appDir)
        {
            if (_initialized || IsDisposed)
            {
                return;
            }

            _appDir = appDir;
            try
            {
                ProfileManager.EnsureProfileSaved(_profileName);
                if (!Directory.Exists(_dataDir))
                {
                    Directory.CreateDirectory(_dataDir);
                }
                if (!Directory.Exists(_webViewDir))
                {
                    Directory.CreateDirectory(_webViewDir);
                }

                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, _webViewDir);
                await _webView.EnsureCoreWebView2Async(env);

                _webView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;
                _webView.CoreWebView2.NewWindowRequested += OnNewWindowRequested;

                await RegisterIdentityProbeAsync();
                StartLicenseWatcher();
                _webView.CoreWebView2.Navigate(GameUrl);

                _initialized = true;
                _baseTrayState = TrayState.Running;
                UpdateLicenseBannerUi();
                RaiseStateChanged();
            }
            catch (Exception ex)
            {
                _baseTrayState = TrayState.SafetyStop;
                RaiseStateChanged();
                Action<AccountTabPage, Exception> handler = InitFailed;
                if (handler != null)
                {
                    handler(this, ex);
                }
            }
        }

        public void ApplyLanguage(string lang)
        {
            _lang = I18n.Normalize(lang);
            UpdateLicenseBannerUi();
        }

        private void StartLicenseWatcher()
        {
            if (_licenseWatcher != null)
            {
                return;
            }
            try
            {
                FileSystemWatcher watcher = new FileSystemWatcher(_dataDir, LicenseValidator.LicenseFileName);
                watcher.NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.Size | NotifyFilters.FileName;
                watcher.SynchronizingObject = this;
                watcher.Changed += OnLicenseFileEvent;
                watcher.Created += OnLicenseFileEvent;
                watcher.Deleted += OnLicenseFileEvent;
                watcher.Renamed += OnLicenseFileRenamed;
                watcher.EnableRaisingEvents = true;
                _licenseWatcher = watcher;
            }
            catch
            {
            }
        }

        private async void OnLicenseFileEvent(object sender, FileSystemEventArgs e)
        {
            if (_suppressLicenseWatcher) return;
            await EvaluateLicenseAndSyncAsync(false);
        }

        private async void OnLicenseFileRenamed(object sender, RenamedEventArgs e)
        {
            if (_suppressLicenseWatcher) return;
            await EvaluateLicenseAndSyncAsync(false);
        }

        private async Task EvaluateLicenseAndSyncAsync(bool checkRemote)
        {
            if (IsDisposed || _licenseCheckBusy)
            {
                return;
            }

            _licenseCheckBusy = true;
            _suppressLicenseWatcher = true;
            try
            {
                if (checkRemote && !string.IsNullOrEmpty(_currentSaveUuidHash))
                {
                    _revalidateBtn.Enabled = false;
                    _licenseLabel.Text = I18n.T(_lang, "lic.checking");
                }

                LicenseValidationResult res;
                if (checkRemote && !string.IsNullOrEmpty(_currentSaveUuidHash))
                {
                    res = await RemoteLicenseClient.FetchAndSyncAsync(_appDir, _profileName, _currentSaveUuidHash);
                }
                else
                {
                    res = LicenseValidator.ValidateProfileLicense(_profileName, _currentSaveUuidHash);
                }

                if (IsDisposed)
                {
                    return;
                }

                _licenseResult = res;
                UpdateLicenseBannerUi();

                if (!res.IsValid)
                {
                    RemoveRegisteredOptimizerScript();
                    if (_optimizerInjected)
                    {
                        _optimizerInjected = false;
                        await TeardownOptimizerInPageAsync();
                    }
                    _pendingCount = 0;
                    _pendingSummary = string.Empty;
                    RaiseStateChanged();
                    return;
                }

                await HotReloadScriptAsync(_appDir);
                RaiseStateChanged();
            }
            catch
            {
            }
            finally
            {
                _suppressLicenseWatcher = false;
                _licenseCheckBusy = false;
                if (!IsDisposed && _revalidateBtn != null)
                {
                    _revalidateBtn.Enabled = true;
                }
            }
        }

        private void UpdateLicenseBannerUi()
        {
            if (IsDisposed || _licenseBanner == null)
            {
                return;
            }

            _copyIdBtn.Text = I18n.T(_lang, "lic.copyId");
            _revalidateBtn.Text = I18n.T(_lang, "lic.revalidate");
            _importLicenseBtn.Text = I18n.T(_lang, "lic.import");
            _openProfileDirBtn.Text = I18n.T(_lang, "lic.openProfileDir");
            _copyIdBtn.Enabled = !string.IsNullOrEmpty(_currentSaveUuidHash);

            LicenseValidationResult res = _licenseResult;
            if (res != null && res.IsValid)
            {
                _licenseBanner.Visible = false;
                return;
            }

            _licenseBanner.Visible = true;
            string code = res != null ? res.StatusCode : "missing";
            if (code == "waiting_save")
            {
                _licenseLabel.Text = I18n.T(_lang, "lic.waitingSave");
            }
            else if (code == "revoked")
            {
                _licenseLabel.Text = I18n.T(_lang, "lic.revoked");
            }
            else if (code == "expired")
            {
                _licenseLabel.Text = I18n.Format(_lang, "lic.expired", res != null ? res.ExpiresAt : "?");
            }
            else if (code == "uuid_mismatch")
            {
                _licenseLabel.Text = I18n.T(_lang, "lic.uuidMismatch");
            }
            else if (code == "device_mismatch")
            {
                _licenseLabel.Text = I18n.T(_lang, "lic.deviceMismatch");
            }
            else if (code == "invalid_signature")
            {
                _licenseLabel.Text = I18n.T(_lang, "lic.invalidSig");
            }
            else if (code == "invalid_json")
            {
                _licenseLabel.Text = I18n.T(_lang, "lic.invalidJson");
            }
            else
            {
                _licenseLabel.Text = I18n.T(_lang, "lic.missing");
            }
        }

        private async void OnImportLicenseClick(object sender, EventArgs e)
        {
            if (string.IsNullOrEmpty(_currentSaveUuidHash))
            {
                RaiseBalloon("RagnaIdle", I18n.T(_lang, "lic.noSaveYet"), ToolTipIcon.Info);
                return;
            }

            using (OpenFileDialog ofd = new OpenFileDialog())
            {
                ofd.Title = I18n.T(_lang, "lic.importTitle");
                ofd.Filter = "License JSON (*.json)|*.json";
                ofd.CheckFileExists = true;
                ofd.Multiselect = false;

                if (ofd.ShowDialog(this) != DialogResult.OK)
                {
                    return;
                }

                try
                {
                    string raw = File.ReadAllText(ofd.FileName, Encoding.UTF8);
                    List<RevokedEntry> revoked = LicenseValidator.LoadCachedRevokedList(_profileName);
                    string deviceHash = LicenseValidator.ComputeDeviceHash();
                    LicenseValidationResult check = LicenseValidator.ValidateLicenseJson(
                        raw,
                        _currentSaveUuidHash,
                        deviceHash,
                        LicenseValidator.PublicKeyXml,
                        revoked);

                    if (!check.IsValid)
                    {
                        RaiseBalloon("RagnaIdle", I18n.T(_lang, "lic.importInvalid"), ToolTipIcon.Warning);
                        return;
                    }

                    _suppressLicenseWatcher = true;
                    try
                    {
                        LicenseValidator.SaveProfileLicenseAtomic(_profileName, raw);
                    }
                    finally
                    {
                        _suppressLicenseWatcher = false;
                    }

                    RaiseBalloon("RagnaIdle", I18n.T(_lang, "lic.importOk"), ToolTipIcon.Info);
                    await EvaluateLicenseAndSyncAsync(false);
                }
                catch
                {
                    RaiseBalloon("RagnaIdle", I18n.T(_lang, "lic.importInvalid"), ToolTipIcon.Warning);
                }
            }
        }

        private void OnCopyActivationIdClick(object sender, EventArgs e)
        {
            if (string.IsNullOrEmpty(_currentSaveUuidHash))
            {
                RaiseBalloon("RagnaIdle", I18n.T(_lang, "lic.noSaveYet"), ToolTipIcon.Info);
                return;
            }
            try
            {
                Clipboard.SetText(_currentSaveUuidHash);
                RaiseBalloon("RagnaIdle", I18n.T(_lang, "lic.copied"), ToolTipIcon.Info);
            }
            catch
            {
            }
        }

        private void OnOpenProfileDirClick(object sender, EventArgs e)
        {
            try
            {
                if (!Directory.Exists(_dataDir))
                {
                    Directory.CreateDirectory(_dataDir);
                }
                Process.Start("explorer.exe", _dataDir);
            }
            catch
            {
            }
        }

        public async Task HotReloadScriptAsync(string appDir)
        {
            _appDir = appDir;
            if (IsDisposed || _webView == null || _webView.CoreWebView2 == null)
            {
                return;
            }

            LicenseValidationResult lic = LicenseValidator.ValidateProfileLicense(_profileName, _currentSaveUuidHash);
            _licenseResult = lic;
            UpdateLicenseBannerUi();
            if (!lic.IsValid)
            {
                RemoveRegisteredOptimizerScript();
                if (_optimizerInjected)
                {
                    _optimizerInjected = false;
                    await TeardownOptimizerInPageAsync();
                }
                return;
            }

            string rawScript = await RegisterOptimizerScriptAsync(appDir);
            if (string.IsNullOrEmpty(rawScript))
            {
                return;
            }

            string currentSource = _webView.CoreWebView2.Source ?? string.Empty;
            if (!currentSource.StartsWith(GameOrigin, StringComparison.OrdinalIgnoreCase))
            {
                return;
            }

            string liveReloadCode = BuildHotReloadScript(rawScript, _profileName, _lang, _lastLoadedScriptVersion, ProfileConfigStore.LoadConfigJson(_profileName));
            await _webView.CoreWebView2.ExecuteScriptAsync(liveReloadCode);
            _optimizerInjected = true;

            string envelope = "{\"source\":\"rio_host\",\"type\":\"hot_reload_applied\",\"version\":"
                + _json.Serialize(_lastLoadedScriptVersion ?? string.Empty)
                + ",\"sha256\":" + _json.Serialize(_lastLoadedScriptSha ?? string.Empty) + "}";
            PostHostMessage(envelope);
        }

        public async Task ReloadPageAsync(string appDir)
        {
            _appDir = appDir;
            if (IsDisposed || _webView == null || _webView.CoreWebView2 == null)
            {
                return;
            }

            LicenseValidationResult lic = LicenseValidator.ValidateProfileLicense(_profileName, _currentSaveUuidHash);
            _licenseResult = lic;
            UpdateLicenseBannerUi();
            if (lic.IsValid)
            {
                await RegisterOptimizerScriptAsync(appDir);
            }
            else
            {
                RemoveRegisteredOptimizerScript();
                _optimizerInjected = false;
            }
            _webView.CoreWebView2.Reload();
        }

        public void SetLanguage(string lang, bool pushToPage)
        {
            string normalized = I18n.SaveProfileLang(_profileName, lang);
            _lang = normalized;
            UpdateLicenseBannerUi();
            if (pushToPage)
            {
                PushLanguageToPage(normalized);
            }
        }

        public void PushLanguageToPage(string lang)
        {
            string normalized = I18n.Normalize(lang);
            string envelope = "{\"source\":\"rio_host\",\"type\":\"set_lang\",\"lang\":" + _json.Serialize(normalized) + "}";
            PostHostMessage(envelope);
        }

        public void PushProfileConfigJson(string configJson)
        {
            string safeCfg = string.IsNullOrEmpty(configJson) ? "{}" : configJson;
            string envelope = "{\"source\":\"rio_host\",\"type\":\"profile_config_sync\",\"profile\":"
                + _json.Serialize(_profileName)
                + ",\"config\":" + safeCfg + "}";
            PostHostMessage(envelope);
        }

        public void FocusApprovalQueue()
        {
            if (IsLicenseValid)
            {
                PostHostMessage("{\"source\":\"rio_host\",\"type\":\"focus_approval_queue\"}");
            }
        }

        public void NotifyScriptUpdateReady(string version, int deferMinutes)
        {
            string envelope = "{\"source\":\"rio_host\",\"type\":\"script_update_ready\",\"version\":"
                + _json.Serialize(version ?? string.Empty)
                + ",\"deferMinutes\":" + deferMinutes + "}";
            PostHostMessage(envelope);
        }

        private void PostHostMessage(string envelope)
        {
            if (IsDisposed || _webView == null || _webView.CoreWebView2 == null)
            {
                return;
            }

            if (InvokeRequired)
            {
                try
                {
                    BeginInvoke(new Action(delegate
                    {
                        if (!IsDisposed && _webView != null && _webView.CoreWebView2 != null)
                        {
                            _webView.CoreWebView2.PostWebMessageAsJson(envelope);
                        }
                    }));
                }
                catch
                {
                }
                return;
            }

            try
            {
                _webView.CoreWebView2.PostWebMessageAsJson(envelope);
            }
            catch
            {
            }
        }

        private async Task TeardownOptimizerInPageAsync()
        {
            if (_webView == null || _webView.CoreWebView2 == null)
            {
                return;
            }
            try
            {
                await _webView.CoreWebView2.ExecuteScriptAsync(
                    "(function(){try{if(typeof window.__rioHotReloadTeardown==='function'){window.__rioHotReloadTeardown('license_blocked');}window.__rioInjected=false;}catch(_){}})();");
            }
            catch
            {
            }
        }

        private void RemoveRegisteredOptimizerScript()
        {
            if (!string.IsNullOrEmpty(_registeredScriptId) && _webView != null && _webView.CoreWebView2 != null)
            {
                try
                {
                    _webView.CoreWebView2.RemoveScriptToExecuteOnDocumentCreated(_registeredScriptId);
                }
                catch
                {
                }
                _registeredScriptId = null;
            }
        }

        private async Task RegisterIdentityProbeAsync()
        {
            if (_webView == null || _webView.CoreWebView2 == null)
            {
                return;
            }
            if (!string.IsNullOrEmpty(_probeScriptId))
            {
                try
                {
                    _webView.CoreWebView2.RemoveScriptToExecuteOnDocumentCreated(_probeScriptId);
                }
                catch
                {
                }
                _probeScriptId = null;
            }

            // Minimal read-only probe: scans ONLY idle-ragnarok-save-v3::<uuid> (ignoring ::guest),
            // NEVER reads sb-*-auth-token or any auth key, sends ONLY SHA-256 hash of <uuid> to C#.
            string probe = BuildIdentityProbeScript();
            _probeScriptId = await _webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(probe);
        }

        private static string BuildIdentityProbeScript()
        {
            StringBuilder sb = new StringBuilder(1400);
            sb.AppendLine("(function () {");
            sb.AppendLine("  try {");
            sb.AppendLine("    if (window.top !== window.self) return;");
            sb.AppendLine("    if (window.location.origin !== '" + GameOrigin + "') return;");
            sb.AppendLine("    if (window.__rioProbeInstalled) return;");
            sb.AppendLine("    window.__rioProbeInstalled = true;");
            sb.AppendLine("    var PREFIX = 'idle-ragnarok-save-v3::';");
            sb.AppendLine("    var lastHash = null;");
            sb.AppendLine("    function toHex(buf) {");
            sb.AppendLine("      var arr = new Uint8Array(buf); var s = '';");
            sb.AppendLine("      for (var i = 0; i < arr.length; i++) { var h = arr[i].toString(16); s += (h.length === 1 ? '0' + h : h); }");
            sb.AppendLine("      return s;");
            sb.AppendLine("    }");
            sb.AppendLine("    function findUuid() {");
            sb.AppendLine("      var best = null; var bestSeq = -1;");
            sb.AppendLine("      for (var i = 0; i < window.localStorage.length; i++) {");
            sb.AppendLine("        var k = window.localStorage.key(i);");
            sb.AppendLine("        if (!k || k.indexOf(PREFIX) !== 0) continue;");
            sb.AppendLine("        var uuid = k.slice(PREFIX.length).trim();");
            sb.AppendLine("        if (!uuid || uuid.toLowerCase() === 'guest') continue;");
            sb.AppendLine("        var seq = 0;");
            sb.AppendLine("        try { var r = window.localStorage.getItem(k); if (r) { var p = JSON.parse(r); seq = Number(p && p.saveSeq || 0) || 0; } } catch (_) {}");
            sb.AppendLine("        if (seq >= bestSeq) { bestSeq = seq; best = uuid; }");
            sb.AppendLine("      }");
            sb.AppendLine("      return best;");
            sb.AppendLine("    }");
            sb.AppendLine("    function postHash(h) {");
            sb.AppendLine("      if (h === lastHash) return; lastHash = h;");
            sb.AppendLine("      try {");
            sb.AppendLine("        var wv = window.chrome && window.chrome.webview;");
            sb.AppendLine("        if (wv && typeof wv.postMessage === 'function') {");
            sb.AppendLine("          wv.postMessage(JSON.stringify({ source: 'rio', type: 'save_identity', saveUuidHash: h || '', hasSave: !!h }));");
            sb.AppendLine("        }");
            sb.AppendLine("      } catch (_) {}");
            sb.AppendLine("    }");
            sb.AppendLine("    function scan() {");
            sb.AppendLine("      if (document.hidden === true) return;");
            sb.AppendLine("      try {");
            sb.AppendLine("        var uuid = findUuid();");
            sb.AppendLine("        if (!uuid) { postHash(''); return; }");
            sb.AppendLine("        if (window.crypto && window.crypto.subtle && typeof TextEncoder === 'function') {");
            sb.AppendLine("          window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(uuid)).then(function(b){ postHash(toHex(b)); }).catch(function(){});");
            sb.AppendLine("        }");
            sb.AppendLine("      } catch (_) {}");
            sb.AppendLine("    }");
            sb.AppendLine("    scan();");
            sb.AppendLine("    setInterval(scan, 4000);");
            sb.AppendLine("    document.addEventListener('visibilitychange', function(){ if (document.hidden === false) scan(); });");
            sb.AppendLine("  } catch (_) {}");
            sb.AppendLine("})();");
            return sb.ToString();
        }

        private async Task<string> RegisterOptimizerScriptAsync(string appDir)
        {
            if (_webView == null || _webView.CoreWebView2 == null)
            {
                return string.Empty;
            }

            RemoveRegisteredOptimizerScript();

            string scriptPath = Path.Combine(appDir, ScriptFileName);
            if (!File.Exists(scriptPath))
            {
                return string.Empty;
            }

            string rawScript = File.ReadAllText(scriptPath, Encoding.UTF8);
            try
            {
                _lastLoadedScriptSha = Updater.ComputeSha256(scriptPath);
                _lastLoadedScriptVersion = Updater.ExtractLocalScriptVersion(scriptPath);
            }
            catch
            {
                _lastLoadedScriptSha = string.Empty;
                _lastLoadedScriptVersion = string.Empty;
            }

            string configJson = ProfileConfigStore.LoadConfigJson(_profileName);
            string wrappedScript = BuildInjectedScript(rawScript, _profileName, _lang, configJson);
            _registeredScriptId = await _webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(wrappedScript);
            return rawScript;
        }

        private static string BuildInjectedScript(string rawScript, string profileName, string lang, string configJson)
        {
            string safeProfile = EscapeJsSingleQuoted(profileName ?? "default");
            string safeLang = I18n.Normalize(lang);
            string safeCfgJson = string.IsNullOrEmpty(configJson) ? "{}" : configJson;
            StringBuilder sb = new StringBuilder(rawScript.Length + safeCfgJson.Length + 1024);
            sb.AppendLine("(function () {");
            sb.AppendLine("  try {");
            sb.AppendLine("    if (window.top !== window.self) return;");
            sb.AppendLine("    if (window.location.origin !== '" + GameOrigin + "') return;");
            sb.AppendLine("    window.__rioProfile = '" + safeProfile + "';");
            sb.AppendLine("    window.__rioLang = '" + safeLang + "';");
            sb.AppendLine("    window.__rioProfileConfig = " + safeCfgJson + ";");
            sb.AppendLine("    if (window.__rioInjected) return;");
            sb.AppendLine("    window.__rioInjected = true;");
            sb.AppendLine("    var reportError = function (err) {");
            sb.AppendLine("      try {");
            sb.AppendLine("        var wv = window.chrome && window.chrome.webview;");
            sb.AppendLine("        if (wv && typeof wv.postMessage === 'function') {");
            sb.AppendLine("          wv.postMessage(JSON.stringify({ source: 'rio', type: 'safety_stop', reason: String(err && err.message || err || 'script_error') }));");
            sb.AppendLine("        }");
            sb.AppendLine("      } catch (_) {}");
            sb.AppendLine("    };");
            sb.AppendLine("    var run = function () {");
            sb.AppendLine("      try {");
            sb.AppendLine(rawScript);
            sb.AppendLine("      } catch (err) { reportError(err); }");
            sb.AppendLine("    };");
            sb.AppendLine("    if (document.readyState === 'loading') {");
            sb.AppendLine("      document.addEventListener('DOMContentLoaded', run, { once: true });");
            sb.AppendLine("    } else {");
            sb.AppendLine("      run();");
            sb.AppendLine("    }");
            sb.AppendLine("  } catch (_) {}");
            sb.AppendLine("})();");
            return sb.ToString();
        }

        private static string BuildHotReloadScript(string rawScript, string profileName, string lang, string version, string configJson)
        {
            string safeProfile = EscapeJsSingleQuoted(profileName ?? "default");
            string safeLang = I18n.Normalize(lang);
            string safeVersion = EscapeJsSingleQuoted(version ?? string.Empty);
            string safeCfgJson = string.IsNullOrEmpty(configJson) ? "{}" : configJson;
            StringBuilder sb = new StringBuilder(rawScript.Length + safeCfgJson.Length + 1120);
            sb.AppendLine("(function () {");
            sb.AppendLine("  try {");
            sb.AppendLine("    if (window.top !== window.self) return 'skip_iframe';");
            sb.AppendLine("    if (window.location.origin !== '" + GameOrigin + "') return 'skip_origin';");
            sb.AppendLine("    if (typeof window.__rioHotReloadTeardown === 'function') {");
            sb.AppendLine("      try { window.__rioHotReloadTeardown('hot_reload'); } catch (_) {}");
            sb.AppendLine("    }");
            sb.AppendLine("    window.__rioInjected = false;");
            sb.AppendLine("    window.__rioProfile = '" + safeProfile + "';");
            sb.AppendLine("    window.__rioLang = '" + safeLang + "';");
            sb.AppendLine("    window.__rioProfileConfig = " + safeCfgJson + ";");
            sb.AppendLine("    window.__rioHotReloadCount = (window.__rioHotReloadCount || 0) + 1;");
            sb.AppendLine("    window.__rioInjected = true;");
            sb.AppendLine(rawScript);
            sb.AppendLine("    try {");
            sb.AppendLine("      var wv = window.chrome && window.chrome.webview;");
            sb.AppendLine("      if (wv && typeof wv.postMessage === 'function') {");
            sb.AppendLine("        wv.postMessage(JSON.stringify({ source: 'rio', type: 'hot_reload_ack', version: '" + safeVersion + "', count: window.__rioHotReloadCount }));");
            sb.AppendLine("      }");
            sb.AppendLine("    } catch (_) {}");
            sb.AppendLine("    return 'ok';");
            sb.AppendLine("  } catch (err) {");
            sb.AppendLine("    try {");
            sb.AppendLine("      var wv2 = window.chrome && window.chrome.webview;");
            sb.AppendLine("      if (wv2 && typeof wv2.postMessage === 'function') {");
            sb.AppendLine("        wv2.postMessage(JSON.stringify({ source: 'rio', type: 'safety_stop', reason: 'hot_reload_error: ' + String(err && err.message || err) }));");
            sb.AppendLine("      }");
            sb.AppendLine("    } catch (_) {}");
            sb.AppendLine("    return 'err';");
            sb.AppendLine("  }");
            sb.AppendLine("})();");
            return sb.ToString();
        }

        private static string EscapeJsSingleQuoted(string value)
        {
            return (value ?? string.Empty).Replace("\\", "\\\\").Replace("'", "\\'").Replace("\r", "").Replace("\n", "");
        }

        private async void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (IsDisposed)
            {
                return;
            }

            try
            {
                string raw = e.TryGetWebMessageAsString();
                if (string.IsNullOrEmpty(raw))
                {
                    return;
                }

                Dictionary<string, object> msg = _json.Deserialize<Dictionary<string, object>>(raw);
                if (msg == null)
                {
                    return;
                }

                string source = ReadString(msg, "source");
                if (!string.Equals(source, "rio", StringComparison.OrdinalIgnoreCase))
                {
                    return;
                }

                string type = ReadString(msg, "type");
                if (string.Equals(type, "save_identity", StringComparison.OrdinalIgnoreCase))
                {
                    string hash = ReadString(msg, "saveUuidHash").ToLowerInvariant();
                    if (!string.Equals(_currentSaveUuidHash, hash, StringComparison.OrdinalIgnoreCase))
                    {
                        _currentSaveUuidHash = hash;
                        await EvaluateLicenseAndSyncAsync(true);
                    }
                }
                else if (string.Equals(type, "approval_pending", StringComparison.OrdinalIgnoreCase))
                {
                    HandleApprovalPending(msg);
                }
                else if (string.Equals(type, "approval_running", StringComparison.OrdinalIgnoreCase))
                {
                    object rObj;
                    bool running = false;
                    if (msg.TryGetValue("running", out rObj) && rObj != null)
                    {
                        bool.TryParse(Convert.ToString(rObj), out running);
                    }
                    if (_approvalRunning != running)
                    {
                        _approvalRunning = running;
                        RaiseStateChanged();
                    }
                }
                else if (string.Equals(type, "script_update_action", StringComparison.OrdinalIgnoreCase))
                {
                    string action = ReadString(msg, "action");
                    Action<AccountTabPage, string> uHandler = ScriptUpdateActionRequested;
                    if (uHandler != null && !string.IsNullOrEmpty(action))
                    {
                        uHandler(this, action);
                    }
                }
                else if (string.Equals(type, "open_external_url", StringComparison.OrdinalIgnoreCase))
                {
                    string rawUrl = ReadString(msg, "url");
                    Uri uri;
                    if (Uri.TryCreate(rawUrl, UriKind.Absolute, out uri) &&
                        (string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)))
                    {
                        Action<AccountTabPage, string> eHandler = ExternalUrlRequested;
                        if (eHandler != null)
                        {
                            eHandler(this, uri.AbsoluteUri);
                        }
                    }
                }
                else if (string.Equals(type, "safety_stop", StringComparison.OrdinalIgnoreCase))
                {
                    HandleSafetyStop(msg);
                }
                else if (string.Equals(type, "status", StringComparison.OrdinalIgnoreCase))
                {
                    HandleStatusMessage(msg);
                }
                else if (string.Equals(type, "hot_reload_ack", StringComparison.OrdinalIgnoreCase))
                {
                    _baseTrayState = TrayState.Running;
                    _lastSafetyBalloonSig = string.Empty;
                    RaiseStateChanged();
                }
                else if (string.Equals(type, "profile_config_pull", StringComparison.OrdinalIgnoreCase))
                {
                    PushProfileConfigJson(ProfileConfigStore.LoadConfigJson(_profileName));
                }
                else if (string.Equals(type, "profile_config_patch", StringComparison.OrdinalIgnoreCase))
                {
                    object patchObj;
                    Dictionary<string, object> patch = null;
                    if (msg.TryGetValue("patch", out patchObj) && patchObj is Dictionary<string, object>)
                    {
                        patch = (Dictionary<string, object>)patchObj;
                    }
                    if (patch != null)
                    {
                        string updatedJson = ProfileConfigStore.MergePatchJson(_profileName, patch);
                        object langObj;
                        if (patch.TryGetValue("lang", out langObj) && langObj != null)
                        {
                            string nextLang = I18n.Normalize(Convert.ToString(langObj));
                            if (!string.Equals(_lang, nextLang, StringComparison.Ordinal))
                            {
                                _lang = nextLang;
                                UpdateLicenseBannerUi();
                                Action<AccountTabPage, string> lHandler = LanguageChanged;
                                if (lHandler != null)
                                {
                                    lHandler(this, nextLang);
                                }
                            }
                        }
                        PushProfileConfigJson(updatedJson);
                    }
                }
                else if (string.Equals(type, "lang_changed", StringComparison.OrdinalIgnoreCase))
                {
                    string nextLang = I18n.SaveProfileLang(_profileName, ReadString(msg, "lang"));
                    _lang = nextLang;
                    UpdateLicenseBannerUi();
                    Action<AccountTabPage, string> lHandler = LanguageChanged;
                    if (lHandler != null)
                    {
                        lHandler(this, nextLang);
                    }
                }
            }
            catch
            {
            }
        }

        private void HandleApprovalPending(Dictionary<string, object> msg)
        {
            int count = ReadInt(msg, "count");
            _pendingCount = count > 0 ? count : 0;

            if (count > 0)
            {
                string title = ReadString(msg, "title");
                string summary = ReadString(msg, "summary");
                _pendingSummary = BuildPendingSummary(msg, summary);
                RaiseStateChanged();

                if (string.IsNullOrEmpty(title))
                {
                    title = I18n.Format(_lang, "msg.pendingTitle", count);
                }

                string sig = count + "|" + summary;
                if (!string.Equals(sig, _lastApprovalBalloonSig, StringComparison.Ordinal))
                {
                    _lastApprovalBalloonSig = sig;
                    RaiseBalloon(title, string.IsNullOrEmpty(summary) ? I18n.T(_lang, "msg.pendingBody") : summary, ToolTipIcon.Warning);
                }
            }
            else
            {
                _pendingSummary = string.Empty;
                _lastApprovalBalloonSig = string.Empty;
                RaiseStateChanged();
            }
        }

        private static string BuildPendingSummary(Dictionary<string, object> msg, string fallback)
        {
            object itemsObj;
            if (msg.TryGetValue("items", out itemsObj) && itemsObj is System.Collections.IEnumerable && !(itemsObj is string))
            {
                StringBuilder sb = new StringBuilder();
                int added = 0;
                foreach (object o in (System.Collections.IEnumerable)itemsObj)
                {
                    Dictionary<string, object> it = o as Dictionary<string, object>;
                    if (it == null) continue;
                    string cat = ReadString(it, "category");
                    string ttl = ReadString(it, "title");
                    if (string.IsNullOrEmpty(ttl)) continue;
                    if (sb.Length > 0) sb.Append("\n");
                    sb.Append("* ");
                    if (!string.IsNullOrEmpty(cat)) sb.Append("[").Append(cat).Append("] ");
                    sb.Append(ttl);
                    added++;
                    if (added >= 4) break;
                }
                if (sb.Length > 0) return sb.ToString();
            }
            return fallback ?? string.Empty;
        }

        private void HandleSafetyStop(Dictionary<string, object> msg)
        {
            string reason = ReadString(msg, "reason");
            if (string.IsNullOrEmpty(reason)) reason = I18n.T(_lang, "msg.safetyTitle");
            _baseTrayState = TrayState.SafetyStop;
            RaiseStateChanged();

            if (!string.Equals(reason, _lastSafetyBalloonSig, StringComparison.Ordinal))
            {
                _lastSafetyBalloonSig = reason;
                RaiseBalloon(I18n.T(_lang, "msg.safetyTitle"), reason, ToolTipIcon.Error);
            }
        }

        private void HandleStatusMessage(Dictionary<string, object> msg)
        {
            string state = ReadString(msg, "state").ToLowerInvariant();
            if (state == "assistant")
            {
                _assistantModeOn = true;
                _lastSafetyBalloonSig = string.Empty;
                _baseTrayState = TrayState.Assistant;
            }
            else if (state == "stopped")
            {
                _baseTrayState = TrayState.SafetyStop;
            }
            else if (state == "paused")
            {
                _assistantModeOn = false;
                _lastSafetyBalloonSig = string.Empty;
                _baseTrayState = TrayState.Paused;
            }
            else if (state == "running")
            {
                _assistantModeOn = false;
                _lastSafetyBalloonSig = string.Empty;
                _baseTrayState = TrayState.Running;
            }
            RaiseStateChanged();
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            if (e == null || string.IsNullOrEmpty(e.Uri)) return;
            Uri uri;
            if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out uri)) return;
            if (!string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
            {
                return;
            }
            string host = (uri.Host ?? string.Empty).ToLowerInvariant();
            if (host == "www.ragnaidle.com.br" ||
                host == "ragnaidle.com.br" ||
                host.EndsWith(".ragnaidle.com.br") ||
                host == "accounts.google.com" ||
                host == "discord.com" ||
                host == "appleid.apple.com")
            {
                return;
            }
            e.Handled = true;
            Action<AccountTabPage, string> eHandler = ExternalUrlRequested;
            if (eHandler != null)
            {
                eHandler(this, uri.AbsoluteUri);
            }
        }

        private void RaiseStateChanged()
        {
            Action<AccountTabPage> handler = StateChanged;
            if (handler != null) handler(this);
        }

        private void RaiseBalloon(string title, string body, ToolTipIcon icon)
        {
            Action<AccountTabPage, string, string, ToolTipIcon> handler = BalloonRequested;
            if (handler != null) handler(this, title, body, icon);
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

        private static int ReadInt(Dictionary<string, object> dict, string key)
        {
            object value;
            if (dict.TryGetValue(key, out value) && value != null)
            {
                int n;
                if (int.TryParse(Convert.ToString(value), out n)) return n;
            }
            return 0;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (_licenseWatcher != null)
                {
                    try
                    {
                        _licenseWatcher.EnableRaisingEvents = false;
                        _licenseWatcher.Dispose();
                    }
                    catch { }
                    _licenseWatcher = null;
                }
                if (_webView != null)
                {
                    try
                    {
                        if (_webView.CoreWebView2 != null)
                        {
                            _webView.CoreWebView2.WebMessageReceived -= OnWebMessageReceived;
                            _webView.CoreWebView2.NewWindowRequested -= OnNewWindowRequested;
                        }
                    }
                    catch { }
                    try { _webView.Dispose(); } catch { }
                }
                if (_secondaryMutex != null)
                {
                    if (_ownsSecondaryMutex)
                    {
                        try { _secondaryMutex.ReleaseMutex(); } catch { }
                        _ownsSecondaryMutex = false;
                    }
                    try { _secondaryMutex.Dispose(); } catch { }
                    _secondaryMutex = null;
                }
            }
            base.Dispose(disposing);
        }
    }
}
