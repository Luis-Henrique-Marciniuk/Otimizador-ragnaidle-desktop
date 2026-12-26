using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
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
        private const string GameOriginBare = "https://ragnaidle.com.br";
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
        private readonly JavaScriptSerializer _json;

        private Mutex _secondaryMutex;
        private bool _ownsSecondaryMutex;
        private bool _licenseCheckBusy;
        private bool _recheckLicensePending;
        private string _appDir;
        private string _probeScriptId;
        private string _registeredScriptId;
        private string _lastLoadedScriptSha;
        private string _lastLoadedScriptVersion;
        private string _currentSaveUuidHash;
        private string _sessionAuthNonce;
        private LicenseValidationResult _licenseResult;
        private string _lang;
        private bool _initialized;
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
            _json.MaxJsonLength = 32 * 1024 * 1024;
            _baseTrayState = TrayState.Paused;
            _appDir = AppDomain.CurrentDomain.BaseDirectory;
            _lastLoadedScriptSha = string.Empty;
            _lastLoadedScriptVersion = string.Empty;
            _currentSaveUuidHash = string.Empty;
            _sessionAuthNonce = string.Empty;
            _pendingSummary = string.Empty;
            LicenseValidator.PurgeInvalidResidualFiles(_profileName);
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
            _copyIdBtn.Padding = new Padding(8, 0, 8, 0);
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
            _revalidateBtn.Padding = new Padding(8, 0, 8, 0);
            _revalidateBtn.FlatStyle = FlatStyle.Flat;
            _revalidateBtn.FlatAppearance.BorderColor = Color.FromArgb(88, 104, 148);
            _revalidateBtn.BackColor = ColBtnDark;
            _revalidateBtn.ForeColor = ColCream;
            _revalidateBtn.Font = new Font("Segoe UI", 8.5f, FontStyle.Regular);
            _revalidateBtn.Cursor = Cursors.Hand;
            _revalidateBtn.Margin = new Padding(0, 0, 2, 0);
            _revalidateBtn.Click += async delegate { await EvaluateLicenseAndSyncAsync(); };

            _licenseActions.Controls.Add(_copyIdBtn);
            _licenseActions.Controls.Add(_revalidateBtn);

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
        public bool IsLicenseValid
        {
            get
            {
                return _licenseResult != null && _licenseResult.IsValid && !IsLicenseResultExpired(_licenseResult);
            }
        }

        public string LicenseExpiresAtRaw
        {
            get { return _licenseResult != null ? (_licenseResult.ExpiresAt ?? string.Empty) : string.Empty; }
        }

        public string LicenseStatusCode
        {
            get { return _licenseResult != null ? (_licenseResult.StatusCode ?? string.Empty) : "missing"; }
        }

        public DateTime? LicenseExpiresAtUtc
        {
            get
            {
                if (_licenseResult == null || string.IsNullOrEmpty(_licenseResult.ExpiresAt))
                {
                    return null;
                }
                DateTime expiresUtc;
                if (DateTime.TryParse(
                    _licenseResult.ExpiresAt,
                    CultureInfo.InvariantCulture,
                    DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal,
                    out expiresUtc))
                {
                    return expiresUtc;
                }
                return null;
            }
        }

        public string FormatLicenseRemaining(string lang)
        {
            bool isEn = string.Equals(lang, "en", StringComparison.OrdinalIgnoreCase);
            if (!IsLicenseValid)
            {
                string code = LicenseStatusCode;
                if (code == "expired") return isEn ? "Expired" : "Expirada";
                if (code == "revoked") return isEn ? "Revoked" : "Revogada";
                return isEn ? "Pending" : "Pendente";
            }
            DateTime? exp = LicenseExpiresAtUtc;
            if (!exp.HasValue) return isEn ? "Active" : "Ativa";
            TimeSpan rem = exp.Value - DateTime.UtcNow;
            if (rem <= TimeSpan.Zero) return isEn ? "Expired" : "Expirada";
            if (rem.TotalDays >= 1.0)
            {
                return string.Format(CultureInfo.InvariantCulture, "{0}d {1}h", (int)Math.Floor(rem.TotalDays), rem.Hours);
            }
            if (rem.TotalHours >= 1.0)
            {
                return string.Format(CultureInfo.InvariantCulture, "{0}h {1}m", (int)Math.Floor(rem.TotalHours), rem.Minutes);
            }
            return "< 1h";
        }

        public async Task RevalidateLicenseAsync()
        {
            await EvaluateLicenseAndSyncAsync();
        }

        private static bool IsLicenseResultExpired(LicenseValidationResult res)
        {
            if (res == null || string.IsNullOrEmpty(res.ExpiresAt))
            {
                return true;
            }
            DateTime expiresUtc;
            if (!DateTime.TryParse(
                res.ExpiresAt,
                CultureInfo.InvariantCulture,
                DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal,
                out expiresUtc))
            {
                return true;
            }
            return DateTime.UtcNow > expiresUtc;
        }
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
                LicenseValidator.PurgeInvalidResidualFiles(_profileName);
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
                _webView.CoreWebView2.NavigationCompleted += OnNavigationCompleted;

                await RegisterIdentityProbeAsync();
                _webView.CoreWebView2.Navigate(GameUrl);

                _initialized = true;
                _baseTrayState = TrayState.Running;
                UpdateLicenseBannerUi();
                TryPushNormalizedCatalogSync();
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

        private static bool IsAllowedGameOrigin(string urlOrOrigin)
        {
            if (string.IsNullOrEmpty(urlOrOrigin))
            {
                return false;
            }
            return urlOrOrigin.StartsWith(GameOrigin, StringComparison.OrdinalIgnoreCase)
                || urlOrOrigin.StartsWith(GameOriginBare, StringComparison.OrdinalIgnoreCase);
        }

        private static string ComputeSha256Hex(string input)
        {
            if (string.IsNullOrEmpty(input))
            {
                return string.Empty;
            }
            using (SHA256 sha = SHA256.Create())
            {
                byte[] bytes = Encoding.UTF8.GetBytes(input);
                byte[] hash = sha.ComputeHash(bytes);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++)
                {
                    sb.Append(hash[i].ToString("x2"));
                }
                return sb.ToString();
            }
        }

        private static string MaskHash(string hash)
        {
            if (string.IsNullOrEmpty(hash) || hash.Length < 10)
            {
                return hash ?? string.Empty;
            }
            return hash.Substring(0, 4) + "..." + hash.Substring(hash.Length - 4);
        }

        private async void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (IsDisposed || e == null || !e.IsSuccess || _webView == null || _webView.CoreWebView2 == null)
            {
                return;
            }
            try
            {
                string src = _webView.CoreWebView2.Source ?? string.Empty;
                if (!IsAllowedGameOrigin(src))
                {
                    return;
                }
                if (string.IsNullOrEmpty(_currentSaveUuidHash))
                {
                    string probed = await ProbeSaveUuidHashNowAsync();
                    if (!string.IsNullOrEmpty(probed) && !string.Equals(_currentSaveUuidHash, probed, StringComparison.OrdinalIgnoreCase))
                    {
                        _currentSaveUuidHash = probed;
                        UpdateLicenseBannerUi();
                        await EvaluateLicenseAndSyncAsync();
                    }
                }
            }
            catch
            {
            }
        }

        private async Task<string> ProbeSaveUuidHashNowAsync()
        {
            if (IsDisposed || _webView == null || _webView.CoreWebView2 == null)
            {
                return string.Empty;
            }
            try
            {
                string src = _webView.CoreWebView2.Source ?? string.Empty;
                if (!IsAllowedGameOrigin(src))
                {
                    return string.Empty;
                }

                // Read-only probe: checks idle-ragnarok-owner first, then idle-ragnarok-save-v3::<uuid>
                // (ignoring ::guest). NEVER reads sb-*-auth-token or any auth/cookie key.
                string js =
                    "(function(){try{" +
                    "if(window.location.origin!=='" + GameOrigin + "'&&window.location.origin!=='" + GameOriginBare + "')return '';" +
                    "var ls=window.localStorage;if(!ls)return '';" +
                    "var P='idle-ragnarok-save-v3::';" +
                    "var owner=(ls.getItem('idle-ragnarok-owner')||'').trim();" +
                    "if(owner&&owner.toLowerCase()!=='guest'){if(ls.getItem(P+owner))return owner;}" +
                    "var best='';var bestSeq=-1;var bestTick=-1;" +
                    "for(var i=0;i<ls.length;i++){" +
                    "var k=ls.key(i);if(!k||k.indexOf(P)!==0)continue;" +
                    "var u=k.slice(P.length).trim();if(!u||u.toLowerCase()==='guest')continue;" +
                    "var seq=0;var tick=0;" +
                    "try{var r=ls.getItem(k);if(r){var p=JSON.parse(r);seq=Number(p&&p.saveSeq||0)||0;tick=Number(p&&p.lastTick||0)||0;}}catch(_){}" +
                    "if(seq>bestSeq||(seq===bestSeq&&tick>bestTick)){bestSeq=seq;bestTick=tick;best=u;}" +
                    "}" +
                    "return best;" +
                    "}catch(_){return '';}})();";

                string rawResult = await _webView.CoreWebView2.ExecuteScriptAsync(js);
                if (string.IsNullOrEmpty(rawResult) || rawResult == "null")
                {
                    return string.Empty;
                }
                string uuid = _json.Deserialize<string>(rawResult);
                if (string.IsNullOrEmpty(uuid))
                {
                    return string.Empty;
                }
                uuid = uuid.Trim();
                if (string.IsNullOrEmpty(uuid) || string.Equals(uuid, "guest", StringComparison.OrdinalIgnoreCase))
                {
                    return string.Empty;
                }
                return ComputeSha256Hex(uuid).ToLowerInvariant();
            }
            catch
            {
                return string.Empty;
            }
        }

        private async Task EvaluateLicenseAndSyncAsync()
        {
            if (IsDisposed)
            {
                return;
            }
            if (_licenseCheckBusy)
            {
                _recheckLicensePending = true;
                return;
            }

            _licenseCheckBusy = true;
            try
            {
                if (string.IsNullOrEmpty(_currentSaveUuidHash))
                {
                    string probed = await ProbeSaveUuidHashNowAsync();
                    if (!string.IsNullOrEmpty(probed))
                    {
                        _currentSaveUuidHash = probed;
                    }
                }

                if (!string.IsNullOrEmpty(_currentSaveUuidHash))
                {
                    _revalidateBtn.Enabled = false;
                    _licenseLabel.Text = I18n.T(_lang, "lic.checking");
                }

                LicenseValidationResult res;
                if (!string.IsNullOrEmpty(_currentSaveUuidHash))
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
                    _sessionAuthNonce = string.Empty;
                    RemoveRegisteredOptimizerScript();
                    await TeardownOptimizerInPageAsync();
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
                _licenseCheckBusy = false;
                if (!IsDisposed && _revalidateBtn != null)
                {
                    _revalidateBtn.Enabled = true;
                }
                if (!IsDisposed && _recheckLicensePending)
                {
                    _recheckLicensePending = false;
                    Task _ignored = EvaluateLicenseAndSyncAsync();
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
            _copyIdBtn.Enabled = true;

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

        private async void OnCopyActivationIdClick(object sender, EventArgs e)
        {
            if (IsDisposed)
            {
                return;
            }
            if (string.IsNullOrEmpty(_currentSaveUuidHash))
            {
                string probed = await ProbeSaveUuidHashNowAsync();
                if (!string.IsNullOrEmpty(probed))
                {
                    _currentSaveUuidHash = probed;
                    UpdateLicenseBannerUi();
                }
            }
            if (IsDisposed)
            {
                return;
            }
            if (string.IsNullOrEmpty(_currentSaveUuidHash))
            {
                RaiseBalloon("RagnaIdle", I18n.T(_lang, "lic.noSaveYet"), ToolTipIcon.Info);
                MessageBox.Show(
                    this,
                    I18n.T(_lang, "lic.noSaveDialog"),
                    I18n.T(_lang, "lic.manualCopyTitle"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information);
                return;
            }

            string idToCopy = _currentSaveUuidHash;
            bool copied = false;
            try
            {
                Clipboard.SetDataObject(idToCopy, true, 5, 60);
                copied = true;
            }
            catch
            {
                copied = false;
            }

            if (!copied)
            {
                ShowActivationIdDialog(idToCopy);
                return;
            }

            try
            {
                _copyIdBtn.Text = I18n.T(_lang, "lic.copiedBtn");
                _licenseLabel.Text = I18n.Format(_lang, "lic.copiedBanner", MaskHash(idToCopy));
                RaiseBalloon("RagnaIdle", I18n.T(_lang, "lic.copied"), ToolTipIcon.Info);
                await Task.Delay(2500);
                if (!IsDisposed)
                {
                    UpdateLicenseBannerUi();
                }
            }
            catch
            {
            }
        }

        private void ShowActivationIdDialog(string activationId)
        {
            using (Form dlg = new Form())
            {
                dlg.Text = I18n.T(_lang, "lic.manualCopyTitle");
                dlg.FormBorderStyle = FormBorderStyle.FixedDialog;
                dlg.StartPosition = FormStartPosition.CenterParent;
                dlg.MaximizeBox = false;
                dlg.MinimizeBox = false;
                dlg.ShowInTaskbar = false;
                dlg.BackColor = ColMidnight;
                dlg.ForeColor = ColCream;
                dlg.ClientSize = new Size(490, 128);

                Label lbl = new Label();
                lbl.Text = I18n.T(_lang, "lic.manualCopyBody");
                lbl.Location = new Point(14, 14);
                lbl.Size = new Size(462, 22);
                lbl.ForeColor = ColBarText;
                lbl.Font = new Font("Segoe UI", 9f, FontStyle.Bold);

                TextBox tb = new TextBox();
                tb.ReadOnly = true;
                tb.Text = activationId ?? string.Empty;
                tb.Location = new Point(14, 42);
                tb.Size = new Size(462, 26);
                tb.BackColor = ColBtnDark;
                tb.ForeColor = ColCream;
                tb.BorderStyle = BorderStyle.FixedSingle;
                tb.Font = new Font("Consolas", 9f, FontStyle.Regular);

                Button okBtn = new Button();
                okBtn.Text = "OK";
                okBtn.DialogResult = DialogResult.OK;
                okBtn.Location = new Point(396, 82);
                okBtn.Size = new Size(80, 30);
                okBtn.FlatStyle = FlatStyle.Flat;
                okBtn.BackColor = ColBtnGold;
                okBtn.ForeColor = ColMidnight;
                okBtn.Font = new Font("Segoe UI", 8.5f, FontStyle.Bold);

                dlg.Controls.Add(lbl);
                dlg.Controls.Add(tb);
                dlg.Controls.Add(okBtn);
                dlg.AcceptButton = okBtn;
                dlg.Shown += delegate { tb.Focus(); tb.SelectAll(); };
                dlg.ShowDialog(this);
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
                _sessionAuthNonce = string.Empty;
                RemoveRegisteredOptimizerScript();
                await TeardownOptimizerInPageAsync();
                return;
            }

            if (string.IsNullOrEmpty(_sessionAuthNonce))
            {
                _sessionAuthNonce = GenerateSessionAuthNonce();
            }

            string rawScript = await RegisterOptimizerScriptAsync(appDir);
            if (string.IsNullOrEmpty(rawScript))
            {
                return;
            }

            string currentSource = _webView.CoreWebView2.Source ?? string.Empty;
            if (!IsAllowedGameOrigin(currentSource))
            {
                return;
            }

            string liveReloadCode = BuildHotReloadScript(rawScript, _profileName, _lang, _lastLoadedScriptVersion, ProfileConfigStore.LoadConfigJson(_profileName), _sessionAuthNonce);
            await _webView.CoreWebView2.ExecuteScriptAsync(liveReloadCode);

            string envelope = "{\"source\":\"rio_host\",\"type\":\"hot_reload_applied\",\"version\":"
                + _json.Serialize(_lastLoadedScriptVersion ?? string.Empty)
                + ",\"sha256\":" + _json.Serialize(_lastLoadedScriptSha ?? string.Empty) + "}";
            PostHostMessage(envelope);
            TryPushNormalizedCatalogSync();
            PushLicenseStatusSync();
        }

        public async Task ReloadPageAsync(string appDir)
        {
            _appDir = appDir;
            if (IsDisposed || _webView == null || _webView.CoreWebView2 == null)
            {
                return;
            }

            // Fail-closed: never pre-inject optimizer on reload; save_identity probe re-runs Fluxo B.
            _sessionAuthNonce = string.Empty;
            RemoveRegisteredOptimizerScript();
            await TeardownOptimizerInPageAsync();
            _pendingCount = 0;
            _pendingSummary = string.Empty;
            _currentSaveUuidHash = string.Empty;
            _licenseResult = LicenseValidator.ValidateProfileLicense(_profileName, string.Empty);
            UpdateLicenseBannerUi();
            RaiseStateChanged();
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

        public void PushUpdateDiagnostics(UpdateDiagnostics diag)
        {
            if (diag == null) return;
            Dictionary<string, object> payload = new Dictionary<string, object>(StringComparer.Ordinal);
            payload["lastUpdateCheck"] = diag.LastUpdateCheck ?? string.Empty;
            payload["localVersion"] = diag.LocalVersion ?? Updater.AppVersion;
            payload["remoteVersion"] = diag.RemoteVersion ?? string.Empty;
            payload["sha256Match"] = diag.Sha256Match;
            payload["binaryUpdateAvailable"] = diag.BinaryUpdateAvailable;
            payload["scriptUpdated"] = diag.ScriptUpdated;
            payload["failureReason"] = diag.FailureReason ?? string.Empty;
            string envelope = "{\"source\":\"rio_host\",\"type\":\"update_diag_sync\",\"diag\":" + _json.Serialize(payload) + "}";
            PostHostMessage(envelope);
        }

        private void PushLicenseStatusSync()
        {
            try
            {
                DateTime? exp = LicenseExpiresAtUtc;
                long remainingSeconds = 0;
                if (IsLicenseValid && exp.HasValue)
                {
                    double secs = (exp.Value - DateTime.UtcNow).TotalSeconds;
                    remainingSeconds = secs > 0 ? (long)Math.Floor(secs) : 0;
                }
                Dictionary<string, object> payload = new Dictionary<string, object>(StringComparer.Ordinal);
                payload["isValid"] = IsLicenseValid;
                payload["statusCode"] = LicenseStatusCode;
                payload["expiresAt"] = LicenseExpiresAtRaw;
                payload["remainingSeconds"] = remainingSeconds;
                payload["labelPt"] = FormatLicenseRemaining("pt-BR");
                payload["labelEn"] = FormatLicenseRemaining("en");
                string envelope = "{\"source\":\"rio_host\",\"type\":\"license_status_sync\",\"license\":" + _json.Serialize(payload) + "}";
                PostHostMessage(envelope);
            }
            catch
            {
            }
        }

        private void TryPushNormalizedCatalogSync()
        {
            try
            {
                LocalCatalogValidationResult res = LocalCatalogSync.TryLoadAndValidate(_appDir);
                bool canSend = IsLicenseValid && res != null && res.IsValid && !string.IsNullOrEmpty(res.RawJson);
                LocalCatalogSync.WriteHostCatalogLog(_profileName, res, canSend);
                if (canSend)
                {
                    string envelope = "{\"source\":\"rio_host\",\"type\":\"catalog_sync\",\"catalog\":" + res.RawJson + "}";
                    PostHostMessage(envelope);
                }
            }
            catch
            {
            }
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

        private static string GenerateSessionAuthNonce()
        {
            byte[] buf = new byte[32];
            using (RNGCryptoServiceProvider rng = new RNGCryptoServiceProvider())
            {
                rng.GetBytes(buf);
            }
            StringBuilder sb = new StringBuilder(buf.Length * 2);
            for (int i = 0; i < buf.Length; i++)
            {
                sb.Append(buf[i].ToString("x2"));
            }
            return sb.ToString();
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
                    "(function(){try{if(typeof window.__rioHotReloadTeardown==='function'){window.__rioHotReloadTeardown('license_blocked');}var r=document.getElementById('rio-root');if(r)r.remove();var s=document.getElementById('rio-style');if(s)s.remove();try{delete window.__rioHostAuthorized;}catch(_){window.__rioHostAuthorized='';}try{delete window.__rioDebug;}catch(_){window.__rioDebug=undefined;}window.__rioInjected=false;}catch(_){}})();");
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
            StringBuilder sb = new StringBuilder(1800);
            sb.AppendLine("(function () {");
            sb.AppendLine("  try {");
            sb.AppendLine("    if (window.top !== window.self) return;");
            sb.AppendLine("    if (window.location.origin !== '" + GameOrigin + "' && window.location.origin !== '" + GameOriginBare + "') return;");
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
            sb.AppendLine("      var ls = window.localStorage; if (!ls) return null;");
            sb.AppendLine("      var owner = (ls.getItem('idle-ragnarok-owner') || '').trim();");
            sb.AppendLine("      if (owner && owner.toLowerCase() !== 'guest' && ls.getItem(PREFIX + owner)) return owner;");
            sb.AppendLine("      var best = null; var bestSeq = -1; var bestTick = -1;");
            sb.AppendLine("      for (var i = 0; i < ls.length; i++) {");
            sb.AppendLine("        var k = ls.key(i);");
            sb.AppendLine("        if (!k || k.indexOf(PREFIX) !== 0) continue;");
            sb.AppendLine("        var uuid = k.slice(PREFIX.length).trim();");
            sb.AppendLine("        if (!uuid || uuid.toLowerCase() === 'guest') continue;");
            sb.AppendLine("        var seq = 0; var tick = 0;");
            sb.AppendLine("        try { var r = ls.getItem(k); if (r) { var p = JSON.parse(r); seq = Number(p && p.saveSeq || 0) || 0; tick = Number(p && p.lastTick || 0) || 0; } } catch (_) {}");
            sb.AppendLine("        if (seq > bestSeq || (seq === bestSeq && tick > bestTick)) { bestSeq = seq; bestTick = tick; best = uuid; }");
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
            sb.AppendLine("    setInterval(scan, 2000);");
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
            string wrappedScript = BuildInjectedScript(rawScript, _profileName, _lang, configJson, _sessionAuthNonce);
            _registeredScriptId = await _webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(wrappedScript);
            return rawScript;
        }

        private static string BuildInjectedScript(string rawScript, string profileName, string lang, string configJson, string authNonce)
        {
            string safeProfile = EscapeJsSingleQuoted(profileName ?? "default");
            string safeLang = I18n.Normalize(lang);
            string safeCfgJson = string.IsNullOrEmpty(configJson) ? "{}" : configJson;
            string safeNonce = EscapeJsSingleQuoted(authNonce ?? string.Empty);
            StringBuilder sb = new StringBuilder(rawScript.Length + safeCfgJson.Length + 1120);
            sb.AppendLine("(function () {");
            sb.AppendLine("  try {");
            sb.AppendLine("    if (window.top !== window.self) return;");
            sb.AppendLine("    if (window.location.origin !== '" + GameOrigin + "' && window.location.origin !== '" + GameOriginBare + "') return;");
            sb.AppendLine("    window.__rioProfile = '" + safeProfile + "';");
            sb.AppendLine("    window.__rioLang = '" + safeLang + "';");
            sb.AppendLine("    window.__rioProfileConfig = " + safeCfgJson + ";");
            sb.AppendLine("    window.__rioHostAuthorized = '" + safeNonce + "';");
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

        private static string BuildHotReloadScript(string rawScript, string profileName, string lang, string version, string configJson, string authNonce)
        {
            string safeProfile = EscapeJsSingleQuoted(profileName ?? "default");
            string safeLang = I18n.Normalize(lang);
            string safeVersion = EscapeJsSingleQuoted(version ?? string.Empty);
            string safeCfgJson = string.IsNullOrEmpty(configJson) ? "{}" : configJson;
            string safeNonce = EscapeJsSingleQuoted(authNonce ?? string.Empty);
            StringBuilder sb = new StringBuilder(rawScript.Length + safeCfgJson.Length + 1220);
            sb.AppendLine("(function () {");
            sb.AppendLine("  try {");
            sb.AppendLine("    if (window.top !== window.self) return 'skip_iframe';");
            sb.AppendLine("    if (window.location.origin !== '" + GameOrigin + "' && window.location.origin !== '" + GameOriginBare + "') return 'skip_origin';");
            sb.AppendLine("    if (typeof window.__rioHotReloadTeardown === 'function') {");
            sb.AppendLine("      try { window.__rioHotReloadTeardown('hot_reload'); } catch (_) {}");
            sb.AppendLine("    }");
            sb.AppendLine("    window.__rioInjected = false;");
            sb.AppendLine("    window.__rioProfile = '" + safeProfile + "';");
            sb.AppendLine("    window.__rioLang = '" + safeLang + "';");
            sb.AppendLine("    window.__rioProfileConfig = " + safeCfgJson + ";");
            sb.AppendLine("    window.__rioHostAuthorized = '" + safeNonce + "';");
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
                        UpdateLicenseBannerUi();
                        if (_licenseCheckBusy)
                        {
                            _recheckLicensePending = true;
                        }
                        else
                        {
                            await EvaluateLicenseAndSyncAsync();
                        }
                    }
                    return;
                }

                // Fail-closed IPC gate: ignore all optimizer messages while unlicensed/revoked.
                if (!IsLicenseValid)
                {
                    if (_licenseResult != null && _licenseResult.IsValid && IsLicenseResultExpired(_licenseResult))
                    {
                        string prevExpires = _licenseResult.ExpiresAt;
                        LicenseValidationResult expired = LicenseValidator.CreateBlockedResult("expired", _currentSaveUuidHash, _licenseResult.DeviceHash);
                        expired.ExpiresAt = prevExpires;
                        _licenseResult = expired;
                        _sessionAuthNonce = string.Empty;
                        RemoveRegisteredOptimizerScript();
                        await TeardownOptimizerInPageAsync();
                        _pendingCount = 0;
                        _pendingSummary = string.Empty;
                        UpdateLicenseBannerUi();
                        RaiseStateChanged();
                    }
                    return;
                }

                if (string.Equals(type, "approval_pending", StringComparison.OrdinalIgnoreCase))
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
                    PushUpdateDiagnostics(Updater.LastDiagnostics);
                    TryPushNormalizedCatalogSync();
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
                if (_webView != null)
                {
                    try
                    {
                        if (_webView.CoreWebView2 != null)
                        {
                            _webView.CoreWebView2.WebMessageReceived -= OnWebMessageReceived;
                            _webView.CoreWebView2.NewWindowRequested -= OnNewWindowRequested;
                            _webView.CoreWebView2.NavigationCompleted -= OnNavigationCompleted;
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
