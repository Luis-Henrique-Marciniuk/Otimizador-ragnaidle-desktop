using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace RagnaIdleDesktop
{
    public enum TrayState
    {
        Running,
        PendingApproval,
        Assistant,
        Paused,
        SafetyStop,
        UpdateAvailable
    }

    public sealed class TrayIconManager : IDisposable
    {
        private const int MaxTooltipLength = 63;

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        private static extern bool DestroyIcon(IntPtr handle);

        private readonly NotifyIcon _notifyIcon;
        private readonly ContextMenuStrip _menu;
        private readonly ToolStripMenuItem _headerItem;
        private readonly ToolStripMenuItem _assistantStatusItem;
        private readonly ToolStripMenuItem _pendingStatusItem;
        private readonly ToolStripMenuItem _showItem;
        private readonly ToolStripMenuItem _accountsItem;
        private readonly ToolStripMenuItem _hotReloadItem;
        private readonly ToolStripMenuItem _reloadItem;
        private readonly ToolStripMenuItem _autoUpdateItem;
        private readonly ToolStripMenuItem _langItem;
        private readonly ToolStripMenuItem _diagMenu;
        private readonly ToolStripMenuItem _updateItem;
        private readonly ToolStripMenuItem _revalidateShaItem;
        private readonly ToolStripMenuItem _openFolderItem;
        private readonly ToolStripMenuItem _exitItem;

        private string _profileName;
        private string _lang;
        private string _lastStateNote;
        private bool _autoUpdateEnabled;
        private bool _assistantOn;
        private int _pendingCount;
        private Icon _baseIcon;
        private Icon _currentIcon;
        private IntPtr _currentIconHandle;
        private TrayState _state;
        private bool _disposed;

        public TrayIconManager(
            string profileName,
            string lang,
            Action onShowWindow,
            Action onManageAccounts,
            Action onHotReload,
            Action onReload,
            Action onCheckUpdate,
            Action onRevalidateSha,
            Action onToggleAutoUpdate,
            bool autoUpdateEnabled,
            Action onToggleLanguage,
            Action onOpenFolder,
            Action onExit)
        {
            _profileName = string.IsNullOrEmpty(profileName) ? "default" : profileName;
            _lang = I18n.Normalize(lang);
            _autoUpdateEnabled = autoUpdateEnabled;
            _lastStateNote = string.Empty;
            _menu = new ContextMenuStrip();

            _headerItem = new ToolStripMenuItem();
            _headerItem.Enabled = false;
            _headerItem.Font = new Font(_menu.Font, FontStyle.Bold);

            _assistantStatusItem = new ToolStripMenuItem();
            _assistantStatusItem.Enabled = false;

            _pendingStatusItem = new ToolStripMenuItem();
            _pendingStatusItem.Enabled = false;

            _showItem = new ToolStripMenuItem();
            _showItem.Click += delegate { if (onShowWindow != null) onShowWindow(); };

            _accountsItem = new ToolStripMenuItem();
            _accountsItem.Click += delegate { if (onManageAccounts != null) onManageAccounts(); };

            _hotReloadItem = new ToolStripMenuItem();
            _hotReloadItem.Click += delegate { if (onHotReload != null) onHotReload(); };

            _reloadItem = new ToolStripMenuItem();
            _reloadItem.Click += delegate { if (onReload != null) onReload(); };

            _autoUpdateItem = new ToolStripMenuItem();
            _autoUpdateItem.CheckOnClick = false;
            _autoUpdateItem.Checked = autoUpdateEnabled;
            _autoUpdateItem.Click += delegate { if (onToggleAutoUpdate != null) onToggleAutoUpdate(); };

            _langItem = new ToolStripMenuItem();
            _langItem.Click += delegate { if (onToggleLanguage != null) onToggleLanguage(); };

            _diagMenu = new ToolStripMenuItem();

            _updateItem = new ToolStripMenuItem();
            _updateItem.Click += delegate { if (onCheckUpdate != null) onCheckUpdate(); };

            _revalidateShaItem = new ToolStripMenuItem();
            _revalidateShaItem.Click += delegate { if (onRevalidateSha != null) onRevalidateSha(); };

            _openFolderItem = new ToolStripMenuItem();
            _openFolderItem.Click += delegate { if (onOpenFolder != null) onOpenFolder(); };

            _diagMenu.DropDownItems.Add(_updateItem);
            _diagMenu.DropDownItems.Add(_revalidateShaItem);
            _diagMenu.DropDownItems.Add(new ToolStripSeparator());
            _diagMenu.DropDownItems.Add(_openFolderItem);

            _exitItem = new ToolStripMenuItem();
            _exitItem.Click += delegate { if (onExit != null) onExit(); };

            _menu.Items.Add(_headerItem);
            _menu.Items.Add(_assistantStatusItem);
            _menu.Items.Add(_pendingStatusItem);
            _menu.Items.Add(new ToolStripSeparator());
            _menu.Items.Add(_showItem);
            _menu.Items.Add(_accountsItem);
            _menu.Items.Add(_hotReloadItem);
            _menu.Items.Add(_reloadItem);
            _menu.Items.Add(_autoUpdateItem);
            _menu.Items.Add(_langItem);
            _menu.Items.Add(new ToolStripSeparator());
            _menu.Items.Add(_diagMenu);
            _menu.Items.Add(new ToolStripSeparator());
            _menu.Items.Add(_exitItem);

            _notifyIcon = new NotifyIcon();
            _notifyIcon.ContextMenuStrip = _menu;
            _notifyIcon.Visible = true;

            _notifyIcon.DoubleClick += delegate { if (onShowWindow != null) onShowWindow(); };
            _notifyIcon.BalloonTipClicked += delegate { if (onShowWindow != null) onShowWindow(); };
            _notifyIcon.MouseClick += delegate(object sender, MouseEventArgs e)
            {
                if (e.Button == MouseButtons.Left && onShowWindow != null)
                {
                    onShowWindow();
                }
            };

            _state = TrayState.Paused;
            try
            {
                _baseIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
                _baseIcon = null;
            }
            ApplyLanguage(_lang);
            SetState(TrayState.Paused, I18n.T(_lang, "tray.state.paused"));
        }

        public TrayState CurrentState
        {
            get { return _state; }
        }

        public void SetActiveProfile(string profileName)
        {
            if (_disposed)
            {
                return;
            }
            _profileName = string.IsNullOrEmpty(profileName) ? "default" : profileName;
            _headerItem.Text = "RagnaIdle · [" + _profileName + "]";
            UpdateTooltip();
        }

        public void ApplyLanguage(string lang)
        {
            if (_disposed)
            {
                return;
            }

            _lang = I18n.Normalize(lang);
            _headerItem.Text = "RagnaIdle · [" + _profileName + "]";
            _showItem.Text = I18n.T(_lang, "tray.show");
            _accountsItem.Text = I18n.T(_lang, "tray.accounts");
            _hotReloadItem.Text = I18n.T(_lang, "tray.hotreload");
            _reloadItem.Text = I18n.T(_lang, "tray.reload");
            _diagMenu.Text = I18n.T(_lang, "tray.diag");
            _updateItem.Text = I18n.T(_lang, "tray.update");
            _revalidateShaItem.Text = I18n.T(_lang, "tray.revalidate");
            _langItem.Text = I18n.T(_lang, "tray.lang");
            _openFolderItem.Text = I18n.T(_lang, "tray.folder");
            _exitItem.Text = I18n.T(_lang, "tray.exit");
            SetAutoUpdateChecked(_autoUpdateEnabled);
            SetStatusSummary(_assistantOn, _pendingCount);
            UpdateTooltip();
        }

        public void SetAutoUpdateChecked(bool enabled)
        {
            if (_disposed)
            {
                return;
            }
            _autoUpdateEnabled = enabled;
            _autoUpdateItem.Checked = enabled;
            _autoUpdateItem.Text = I18n.T(_lang, enabled ? "tray.autoupdate.on" : "tray.autoupdate.off");
            UpdateTooltip();
        }

        public void SetStatusSummary(bool assistantOn, int pendingCount)
        {
            if (_disposed)
            {
                return;
            }
            _assistantOn = assistantOn;
            _pendingCount = pendingCount > 0 ? pendingCount : 0;
            _assistantStatusItem.Text = I18n.T(_lang, _assistantOn ? "tray.assistant.on" : "tray.assistant.off");
            _pendingStatusItem.Text = I18n.Format(_lang, "tray.pending", _pendingCount);
            UpdateTooltip();
        }

        public void SetState(TrayState state, string tooltip)
        {
            if (_disposed)
            {
                return;
            }

            _state = state;
            _lastStateNote = string.IsNullOrEmpty(tooltip)
                ? string.Empty
                : tooltip.Replace("RagnaIdle Desktop - ", "").Trim();
            ApplyIconForState(state);
            UpdateTooltip();
        }

        private void UpdateTooltip()
        {
            if (_disposed)
            {
                return;
            }

            string autoPart = I18n.T(_lang, _autoUpdateEnabled ? "tray.tooltip.auto.on" : "tray.tooltip.auto.off");
            string queuePart = I18n.Format(_lang, "tray.tooltip.queue", _pendingCount);
            string baseText = string.Format("RagnaIdle [{0}] · {1} · {2}", _profileName, autoPart, queuePart);
            if (_state == TrayState.SafetyStop || _state == TrayState.UpdateAvailable)
            {
                if (!string.IsNullOrEmpty(_lastStateNote))
                {
                    baseText = string.Format("[{0}] {1} · {2}", _profileName, _lastStateNote, queuePart);
                }
            }
            _notifyIcon.Text = TruncateTooltip(baseText);
        }

        public void ShowBalloon(string title, string message, ToolTipIcon icon)
        {
            if (_disposed)
            {
                return;
            }

            string safeTitle = string.IsNullOrEmpty(title)
                ? ("RagnaIdle · [" + _profileName + "]")
                : ("RagnaIdle · [" + _profileName + "] — " + title);
            string safeMessage = string.IsNullOrEmpty(message) ? string.Empty : message;
            if (safeMessage.Length > 250)
            {
                safeMessage = safeMessage.Substring(0, 247) + "...";
            }

            _notifyIcon.ShowBalloonTip(5000, safeTitle, safeMessage, icon);
        }

        private void ApplyIconForState(TrayState state)
        {
            Color badgeColor;
            string glyph = string.Empty;

            switch (state)
            {
                case TrayState.Running:
                    badgeColor = Color.FromArgb(60, 208, 112);   // #3CD070
                    break;
                case TrayState.PendingApproval:
                    badgeColor = Color.FromArgb(230, 184, 76);   // #E6B84C
                    glyph = "!";
                    break;
                case TrayState.Assistant:
                    badgeColor = Color.FromArgb(90, 196, 248);   // #5AC4F8
                    glyph = "A";
                    break;
                case TrayState.SafetyStop:
                    badgeColor = Color.FromArgb(232, 93, 104);   // #E85D68
                    glyph = "!";
                    break;
                case TrayState.UpdateAvailable:
                    badgeColor = Color.FromArgb(246, 216, 132);  // #F6D884
                    glyph = "^";
                    break;
                default:
                    badgeColor = Color.FromArgb(156, 166, 196);  // #9CA6C4
                    break;
            }

            Bitmap bmp = new Bitmap(16, 16);
            IntPtr newHandle = IntPtr.Zero;
            try
            {
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.Clear(Color.Transparent);

                    if (_baseIcon != null)
                    {
                        g.DrawIcon(_baseIcon, new Rectangle(0, 0, 16, 16));
                        using (SolidBrush outline = new SolidBrush(Color.FromArgb(18, 22, 41)))
                        {
                            g.FillEllipse(outline, 8, 8, 8, 8);
                        }
                        using (SolidBrush dot = new SolidBrush(badgeColor))
                        {
                            g.FillEllipse(dot, 9, 9, 6, 6);
                        }
                    }
                    else
                    {
                        using (SolidBrush bg = new SolidBrush(Color.FromArgb(18, 22, 41)))
                        {
                            g.FillEllipse(bg, 0, 0, 15, 15);
                        }
                        using (Pen border = new Pen(badgeColor, 1.5f))
                        {
                            g.DrawEllipse(border, 1, 1, 13, 13);
                        }
                        if (string.IsNullOrEmpty(glyph))
                        {
                            using (SolidBrush dot = new SolidBrush(badgeColor))
                            {
                                g.FillEllipse(dot, 4, 4, 7, 7);
                            }
                        }
                        else
                        {
                            using (Font font = new Font("Segoe UI", 8.5f, FontStyle.Bold, GraphicsUnit.Pixel))
                            using (SolidBrush textBrush = new SolidBrush(badgeColor))
                            {
                                StringFormat sf = new StringFormat();
                                sf.Alignment = StringAlignment.Center;
                                sf.LineAlignment = StringAlignment.Center;
                                g.DrawString(glyph, font, textBrush, new RectangleF(0, 0, 16, 16), sf);
                            }
                        }
                    }
                }

                newHandle = bmp.GetHicon();
                Icon newIcon = Icon.FromHandle(newHandle);

                Icon oldIcon = _currentIcon;
                IntPtr oldHandle = _currentIconHandle;

                _notifyIcon.Icon = newIcon;
                _currentIcon = newIcon;
                _currentIconHandle = newHandle;
                newHandle = IntPtr.Zero;

                if (oldIcon != null)
                {
                    oldIcon.Dispose();
                }
                if (oldHandle != IntPtr.Zero)
                {
                    DestroyIcon(oldHandle);
                }
            }
            finally
            {
                if (newHandle != IntPtr.Zero)
                {
                    DestroyIcon(newHandle);
                }
                bmp.Dispose();
            }
        }

        private static string TruncateTooltip(string text)
        {
            string value = string.IsNullOrEmpty(text)
                ? "RagnaIdle Desktop"
                : text.Replace("\r", " ").Replace("\n", " ").Trim();
            if (value.Length > MaxTooltipLength)
            {
                return value.Substring(0, MaxTooltipLength - 3) + "...";
            }
            return value;
        }

        public void Dispose()
        {
            if (_disposed)
            {
                return;
            }
            _disposed = true;

            _notifyIcon.Visible = false;
            _notifyIcon.Icon = null;

            if (_currentIcon != null)
            {
                _currentIcon.Dispose();
                _currentIcon = null;
            }
            if (_currentIconHandle != IntPtr.Zero)
            {
                DestroyIcon(_currentIconHandle);
                _currentIconHandle = IntPtr.Zero;
            }
            if (_baseIcon != null)
            {
                _baseIcon.Dispose();
                _baseIcon = null;
            }

            _notifyIcon.Dispose();
            _menu.Dispose();
        }
    }
}
