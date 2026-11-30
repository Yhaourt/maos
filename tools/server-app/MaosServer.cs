// maOS Serveur: the household's PC app for its maOS server.
//
//   - Console branchée: link the console plugged in over USB to the server.
//     Its key is made on the server (over SSH) and sent to the console over
//     adb: nothing to copy or type.
//   - Consoles et sauvegardes: the consoles the server knows and their saves
//     (download, previous copy, deleted ones put back, a console's key removed).
//   - Serveur: install or update the server (its files are inside this app)
//     and where it is: how ssh reaches it, its https address.
//
// It uses the PC's own ssh (with your key: ~/.ssh/config works) and adb.
// Settings in %APPDATA%\maOS\serveur.json (no key in it).
// Built by build.ps1 next to this file (C# 5, the compiler that comes with
// Windows). See server/README.md.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace Maos
{
    static class Program
    {
        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm());
        }
    }

    // ----------------------------------------------------------- Settings ----

    class Settings
    {
        public string Ssh = "";            // how ssh reaches the server: a ~/.ssh/config Host, or user@address
        public string Url = "";            // the server's https address, given to the consoles

        static string FilePath
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "maOS", "serveur.json"); }
        }

        public static Settings Load()
        {
            var s = new Settings();
            try
            {
                var d = new JavaScriptSerializer().Deserialize<Dictionary<string, string>>(File.ReadAllText(FilePath));
                if (d.ContainsKey("ssh")) s.Ssh = d["ssh"] ?? "";
                if (d.ContainsKey("url")) s.Url = d["url"] ?? "";
            }
            catch (Exception) { /* first start */ }
            return s;
        }

        public void Save()
        {
            Directory.CreateDirectory(Path.GetDirectoryName(FilePath));
            File.WriteAllText(FilePath, new JavaScriptSerializer().Serialize(new Dictionary<string, string> { { "ssh", Ssh }, { "url", Url } }));
        }
    }

    // ------------------------------------------------------ Shell commands ----

    class Result
    {
        public int Code;
        public string Out = "";
        public string Err = "";
        public bool Ok { get { return Code == 0; } }
        public string Message { get { var m = (Err.Trim().Length > 0 ? Err : Out).Trim(); return m.Length > 0 ? m : "code " + Code; } }
    }

    static class Shell
    {
        public static Task<Result> Run(string exe, string args)
        {
            return Task.Run(() =>
            {
                var r = new Result();
                try
                {
                    var psi = new ProcessStartInfo(exe, args)
                    {
                        UseShellExecute = false, CreateNoWindow = true,
                        RedirectStandardOutput = true, RedirectStandardError = true,
                        StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
                    };
                    using (var p = Process.Start(psi))
                    {
                        var o = p.StandardOutput.ReadToEndAsync();
                        var e = p.StandardError.ReadToEndAsync();
                        p.WaitForExit();
                        r.Code = p.ExitCode;
                        r.Out = o.Result;
                        r.Err = e.Result;
                    }
                }
                catch (Exception ex)
                {
                    r.Code = -1;
                    r.Err = exe + " : " + ex.Message;
                }
                return r;
            });
        }

        const string SshOpts = "-o BatchMode=yes -o ConnectTimeout=10 ";

        /// <summary>A command on the server. Its parts are checked by the callers (no quotes inside).</summary>
        public static Task<Result> Ssh(string target, string command)
        {
            return Run("ssh", SshOpts + target + " \"" + command + "\"");
        }

        public static Task<Result> Scp(string target, IEnumerable<string> files, string dir)
        {
            return Run("scp", SshOpts + "-q " + string.Join(" ", files.Select(f => "\"" + f + "\"")) + " " + target + ":" + dir + "/");
        }

        public static Task<Result> Adb(string args)
        {
            return Run(AdbPath(), args);
        }

        static string AdbPath()
        {
            var sdk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Android", "Sdk", "platform-tools", "adb.exe");
            return File.Exists(sdk) && !OnPath("adb.exe") ? sdk : "adb";
        }

        static bool OnPath(string exe)
        {
            return (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';').Any(d => { try { return File.Exists(Path.Combine(d, exe)); } catch (Exception) { return false; } });
        }
    }

    // ------------------------------------------------------------- Tunnel ----
    // The server's owner API answers on the server only (127.0.0.1:8788): an
    // ssh tunnel brings it to a free port of this PC while the app is open.

    class Tunnel : IDisposable
    {
        Process process;
        public int Port;
        string target;

        public async Task<string> Open(string ssh)
        {
            if (process != null && !process.HasExited && target == ssh) return null;
            Dispose();
            var l = new TcpListener(IPAddress.Loopback, 0);
            l.Start();
            Port = ((IPEndPoint)l.LocalEndpoint).Port;
            l.Stop();
            target = ssh;
            process = Process.Start(new ProcessStartInfo("ssh",
                "-N -o BatchMode=yes -o ExitOnForwardFailure=yes -o ConnectTimeout=10 -L " + Port + ":127.0.0.1:8788 " + ssh)
            { UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = true });
            for (int i = 0; i < 60; i++)
            {
                if (process.HasExited) return "ssh " + ssh + " : " + process.StandardError.ReadToEnd().Trim();
                try
                {
                    using (var c = new TcpClient()) { c.Connect(IPAddress.Loopback, Port); }
                    return null;
                }
                catch (SocketException) { /* not yet */ }
                await Task.Delay(250);
            }
            return "Pas de tunnel vers " + ssh;
        }

        public void Dispose()
        {
            try { if (process != null && !process.HasExited) process.Kill(); } catch (Exception) { }
            process = null;
        }
    }

    // ---------------------------------------------------------------- API ----

    class Api
    {
        readonly HttpClient http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };
        public int Port;

        string Url(string path) { return "http://127.0.0.1:" + Port + path; }

        async Task<object> Send(HttpMethod method, string path, object body)
        {
            var req = new HttpRequestMessage(method, Url(path));
            if (method != HttpMethod.Get) req.Headers.Add("X-Maos-Admin", "1");
            if (body != null) req.Content = new StringContent(json.Serialize(body), Encoding.UTF8, "application/json");
            var res = await http.SendAsync(req);
            var text = await res.Content.ReadAsStringAsync();
            var o = json.DeserializeObject(text);
            if (!res.IsSuccessStatusCode)
            {
                var d = o as Dictionary<string, object>;
                throw new Exception(d != null && d.ContainsKey("error") ? d["error"].ToString() : "HTTP " + (int)res.StatusCode);
            }
            return o;
        }

        public Task<object> Get(string path) { return Send(HttpMethod.Get, path, null); }
        public Task<object> Post(string path, object body) { return Send(HttpMethod.Post, path, body ?? new Dictionary<string, object>()); }
        public Task<object> Delete(string path) { return Send(HttpMethod.Delete, path, null); }

        public Task<byte[]> Download(string path)
        {
            return http.GetByteArrayAsync(Url(path));
        }

        public static string Enc(string s) { return Uri.EscapeDataString(s); }
        public static string EncPath(string p) { return string.Join("/", p.Split('/').Select(Enc)); }
    }

    // ----------------------------------------------------------------- UI ----

    class MainForm : Form
    {
        static readonly Color Bg = Color.FromArgb(243, 244, 248);
        static readonly Color Surface = Color.White;
        static readonly Color Accent = Color.FromArgb(47, 182, 232);
        static readonly Color Text2 = Color.FromArgb(91, 96, 110);
        static readonly Color Danger = Color.FromArgb(217, 58, 74);
        static readonly Regex ConsoleName = new Regex("^[a-z0-9][a-z0-9-]{0,31}$");
        static readonly Regex SshTarget = new Regex(@"^[A-Za-z0-9_.@-]+$");

        readonly Settings settings = Settings.Load();
        readonly Tunnel tunnel = new Tunnel();
        readonly Api api = new Api();
        readonly Panel content = new Panel { Dock = DockStyle.Fill, Padding = new Padding(28, 20, 28, 20), BackColor = Bg };
        readonly List<Button> nav = new List<Button>();
        Panel pageConsole, pageSaves, pageServer;

        public MainForm()
        {
            Text = "maOS Serveur";
            Font = new Font("Segoe UI", 10f);
            BackColor = Bg;
            ClientSize = new Size(1280, 720);
            MinimumSize = new Size(1180, 600);
            StartPosition = FormStartPosition.CenterScreen;

            var side = new FlowLayoutPanel { Dock = DockStyle.Left, Width = 230, FlowDirection = FlowDirection.TopDown, Padding = new Padding(16, 20, 8, 0), BackColor = Bg };
            side.Controls.Add(new Label { Text = "maOS Serveur", Font = new Font("Segoe UI Semibold", 15f), AutoSize = true, Margin = new Padding(8, 0, 0, 18) });
            pageConsole = BuildConsolePage();
            pageSaves = BuildSavesPage();
            pageServer = BuildServerPage();
            AddNav(side, "Console branchée", pageConsole);
            AddNav(side, "Consoles et sauvegardes", pageSaves);
            AddNav(side, "Serveur", pageServer);
            Controls.Add(content);
            Controls.Add(side);
            FormClosed += (s, e) => tunnel.Dispose();
            Shown += (s, e) => ShowPage(string.IsNullOrEmpty(settings.Ssh) ? pageServer : pageConsole);
        }

        void AddNav(Control side, string text, Panel page)
        {
            var b = new Button { Text = text, Width = 200, Height = 44, FlatStyle = FlatStyle.Flat, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(10, 0, 0, 0), Tag = page, Cursor = Cursors.Hand };
            b.FlatAppearance.BorderSize = 0;
            b.Click += (s, e) => ShowPage(page);
            nav.Add(b);
            side.Controls.Add(b);
        }

        void ShowPage(Panel page)
        {
            content.Controls.Clear();
            content.Controls.Add(page);
            foreach (var b in nav)
            {
                bool on = b.Tag == page;
                b.BackColor = on ? Surface : Bg;
                b.Font = on ? new Font("Segoe UI Semibold", 10.5f) : new Font("Segoe UI", 10.5f);
            }
            if (page == pageConsole) RefreshConsole();
            if (page == pageSaves) RefreshConsoles();
            if (page == pageServer) RefreshServer();
        }

        // Helpers to build the pages.
        static Label Title(string text)
        {
            return new Label { Text = text, Font = new Font("Segoe UI Semibold", 16f), AutoSize = true, Margin = new Padding(0, 0, 0, 12) };
        }
        static Label Note(string text, int width)
        {
            return new Label { Text = text, ForeColor = Text2, MaximumSize = new Size(width, 0), AutoSize = true, Margin = new Padding(0, 4, 0, 12) };
        }
        static Button Btn(string text, bool primary)
        {
            var b = new Button { Text = text, AutoSize = true, Height = 36, Padding = new Padding(10, 0, 10, 0), FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand, Margin = new Padding(0, 4, 10, 4) };
            b.FlatAppearance.BorderSize = primary ? 0 : 1;
            b.FlatAppearance.BorderColor = Color.FromArgb(220, 223, 230);
            b.BackColor = primary ? Accent : Surface;
            b.ForeColor = primary ? Color.White : Color.Black;
            if (primary) b.Font = new Font("Segoe UI Semibold", 10f);
            return b;
        }
        static FlowLayoutPanel Column()
        {
            return new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true, BackColor = Bg };
        }
        static FlowLayoutPanel Line()
        {
            return new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.LeftToRight, WrapContents = false, Margin = new Padding(0, 0, 0, 6) };
        }
        bool Configured(Label status)
        {
            if (!string.IsNullOrEmpty(settings.Ssh) && !string.IsNullOrEmpty(settings.Url)) return true;
            status.Text = "Indique d'abord le serveur (page Serveur).";
            status.ForeColor = Danger;
            return false;
        }

        // ----------------------------------------------- Console branchée ----

        Label consoleState, consoleResult;
        TextBox consoleName;
        Button linkBtn, unlinkBtn;
        string consoleSerial;

        Panel BuildConsolePage()
        {
            var page = new Panel { Dock = DockStyle.Fill };
            var col = Column();
            col.Controls.Add(Title("Console branchée"));
            col.Controls.Add(Note("Branche la console au PC en USB. Relier lui donne sa clé pour le serveur : elle y sauvegarde ensuite ses parties toute seule.", 640));
            consoleState = new Label { AutoSize = true, Font = new Font("Segoe UI Semibold", 11f), Margin = new Padding(0, 4, 0, 14) };
            col.Controls.Add(consoleState);
            col.Controls.Add(new Label { Text = "Nom de la console sur le serveur", AutoSize = true, ForeColor = Text2 });
            consoleName = new TextBox { Width = 280, Margin = new Padding(0, 4, 0, 4) };
            col.Controls.Add(consoleName);
            col.Controls.Add(Note("Minuscules, chiffres et tirets, comme salon ou console-lea. Un nom déjà connu reçoit une nouvelle clé : ses sauvegardes restent.", 640));
            var line = Line();
            linkBtn = Btn("Relier au serveur", true);
            unlinkBtn = Btn("Délier", false);
            var again = Btn("Actualiser", false);
            linkBtn.Click += async (s, e) => await LinkConsole();
            unlinkBtn.Click += async (s, e) => await UnlinkConsole();
            again.Click += (s, e) => RefreshConsole();
            line.Controls.AddRange(new Control[] { linkBtn, unlinkBtn, again });
            col.Controls.Add(line);
            consoleResult = new Label { AutoSize = true, MaximumSize = new Size(640, 0), Margin = new Padding(0, 10, 0, 0) };
            col.Controls.Add(consoleResult);
            page.Controls.Add(col);
            return page;
        }

        async void RefreshConsole()
        {
            consoleState.Text = "Recherche de la console…";
            consoleState.ForeColor = Color.Black;
            var r = await Shell.Adb("devices -l");
            consoleSerial = null;
            if (!r.Ok)
            {
                consoleState.Text = "adb introuvable (Android platform-tools).";
                consoleState.ForeColor = Danger;
            }
            else
            {
                var lines = r.Out.Split('\n').Select(l => l.Trim()).Where(l => Regex.IsMatch(l, @"\sdevice(\s|$)")).ToList();
                if (lines.Count == 0) { consoleState.Text = "Aucune console branchée (USB, débogage autorisé)."; consoleState.ForeColor = Text2; }
                else if (lines.Count > 1) { consoleState.Text = "Plusieurs appareils branchés : n'en garde qu'un."; consoleState.ForeColor = Danger; }
                else
                {
                    consoleSerial = lines[0].Split(' ')[0];
                    var m = Regex.Match(lines[0], @"model:(\S+)");
                    var maos = await Shell.Adb("-s " + consoleSerial + " shell pm path com.maos.launcher");
                    if (!maos.Out.Contains("package:"))
                    {
                        consoleState.Text = (m.Success ? m.Groups[1].Value.Replace('_', ' ') : consoleSerial) + " : maOS n'est pas installé.";
                        consoleState.ForeColor = Danger;
                        consoleSerial = null;
                    }
                    else
                    {
                        consoleState.Text = "Console branchée : " + (m.Success ? m.Groups[1].Value.Replace('_', ' ') : consoleSerial);
                        consoleState.ForeColor = Color.FromArgb(45, 157, 99);
                    }
                }
            }
            linkBtn.Enabled = unlinkBtn.Enabled = consoleSerial != null;
        }

        async Task LinkConsole()
        {
            if (!Configured(consoleResult) || consoleSerial == null) return;
            var name = consoleName.Text.Trim();
            if (!ConsoleName.IsMatch(name)) { Say(consoleResult, "Nom : minuscules, chiffres et tirets (ex. salon).", true); return; }
            linkBtn.Enabled = false;
            Say(consoleResult, "Création de la clé sur le serveur…", false);
            var list = await Shell.Ssh(settings.Ssh, "sudo -n maos-server list");
            if (!list.Ok) { Say(consoleResult, "Serveur injoignable : " + list.Message, true); linkBtn.Enabled = true; return; }
            if (Regex.IsMatch(list.Out, "^" + Regex.Escape(name) + @"\s", RegexOptions.Multiline))
            {
                if (MessageBox.Show(this, name + " est déjà connue du serveur. Lui donner une nouvelle clé ? L'ancienne cessera de marcher (ses sauvegardes restent).",
                        "maOS Serveur", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) { Say(consoleResult, "", false); linkBtn.Enabled = true; return; }
                await Shell.Ssh(settings.Ssh, "sudo -n maos-server remove " + name);
            }
            var add = await Shell.Ssh(settings.Ssh, "sudo -n maos-server add " + name);
            var key = add.Out.Trim().Split('\n').Last().Trim();
            if (!add.Ok || !Regex.IsMatch(key, "^[A-Za-z0-9_-]{20,}$")) { Say(consoleResult, "Le serveur n'a pas créé de clé : " + add.Message, true); linkBtn.Enabled = true; return; }
            var send = await Shell.Adb("-s " + consoleSerial + " shell am start -n com.maos.launcher/.MainActivity --es maos_server_url " + settings.Url + " --es maos_server_key " + key);
            key = null;
            if (!send.Ok) Say(consoleResult, "La clé n'a pas pu être envoyée à la console : " + send.Message, true);
            else Say(consoleResult, name + " est reliée à " + settings.Url + ". Elle envoie ses sauvegardes maintenant (Paramètres › Serveur sur la console).", false);
            linkBtn.Enabled = true;
        }

        async Task UnlinkConsole()
        {
            if (consoleSerial == null) return;
            var r = await Shell.Adb("-s " + consoleSerial + " shell am start -n com.maos.launcher/.MainActivity --ez maos_server_forget true");
            Say(consoleResult, r.Ok ? "La console n'utilise plus de serveur. Sa clé reste valable sur le serveur : retire-la dans Consoles et sauvegardes." : r.Message, !r.Ok);
        }

        static void Say(Label l, string text, bool error)
        {
            l.Text = text;
            l.ForeColor = error ? Danger : Color.Black;
        }

        // ---------------------------------------- Consoles et sauvegardes ----

        ListBox consoleList;
        ListView savesList, deletedList;
        Label savesState;
        Button removeKeyBtn;
        List<Dictionary<string, object>> consoles = new List<Dictionary<string, object>>();
        Dictionary<string, object> profiles = new Dictionary<string, object>();

        Panel BuildSavesPage()
        {
            var page = new Panel { Dock = DockStyle.Fill };
            var grid = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 2, BackColor = Bg };
            grid.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 240));
            grid.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            grid.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            grid.RowStyles.Add(new RowStyle(SizeType.Percent, 100));

            var head = Line();
            head.Controls.Add(Title("Consoles et sauvegardes"));
            savesState = new Label { AutoSize = true, ForeColor = Text2, Margin = new Padding(12, 10, 0, 0) };
            head.Controls.Add(savesState);
            grid.Controls.Add(head, 0, 0);
            grid.SetColumnSpan(head, 2);

            var left = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false };
            consoleList = new ListBox { Width = 220, Height = 300, BorderStyle = BorderStyle.None, IntegralHeight = false, ItemHeight = 28, DrawMode = DrawMode.OwnerDrawFixed };
            consoleList.DrawItem += DrawConsole;
            consoleList.SelectedIndexChanged += async (s, e) => await LoadFiles();
            left.Controls.Add(consoleList);
            var refresh = Btn("Actualiser", false);
            refresh.Click += (s, e) => RefreshConsoles();
            removeKeyBtn = Btn("Retirer la clé", false);
            removeKeyBtn.ForeColor = Danger;
            removeKeyBtn.Click += async (s, e) => await RemoveKey();
            left.Controls.Add(refresh);
            left.Controls.Add(removeKeyBtn);
            left.Controls.Add(Note("Retirer la clé : la console ne peut plus sauvegarder. Ses sauvegardes restent ici.", 220));
            grid.Controls.Add(left, 0, 1);

            var right = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 6 };
            right.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            right.RowStyles.Add(new RowStyle(SizeType.Percent, 62));
            right.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            right.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            right.RowStyles.Add(new RowStyle(SizeType.Percent, 38));
            right.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            right.Controls.Add(new Label { Text = "SAUVEGARDES", ForeColor = Text2, AutoSize = true, Font = new Font("Segoe UI Semibold", 9f) }, 0, 0);
            savesList = MakeList(new[] { "Profil", "Jeu", "Sauvegarde", "Date", "Taille", "Précédente" }, new[] { 100, 140, 150, 140, 70, 90 });
            right.Controls.Add(savesList, 0, 1);
            var saveBtns = Line();
            var dl = Btn("Télécharger", false);
            var dlPrev = Btn("Télécharger la version précédente", false);
            dl.Click += async (s, e) => await DownloadSelected(savesList, "saves");
            dlPrev.Click += async (s, e) => await DownloadSelected(savesList, "previous");
            saveBtns.Controls.AddRange(new Control[] { dl, dlPrev });
            right.Controls.Add(saveBtns, 0, 2);
            right.Controls.Add(new Label { Text = "SUPPRIMÉES SUR LA CONSOLE", ForeColor = Text2, AutoSize = true, Font = new Font("Segoe UI Semibold", 9f), Margin = new Padding(0, 10, 0, 0) }, 0, 3);
            deletedList = MakeList(new[] { "Profil", "Jeu", "Sauvegarde", "Supprimée le", "Taille" }, new[] { 100, 140, 150, 140, 70 });
            right.Controls.Add(deletedList, 0, 4);
            var delBtns = Line();
            var undelete = Btn("Remettre", false);
            var dlDel = Btn("Télécharger", false);
            undelete.Click += async (s, e) => await Undelete();
            dlDel.Click += async (s, e) => await DownloadSelected(deletedList, "deleted");
            delBtns.Controls.AddRange(new Control[] { undelete, dlDel });
            delBtns.Controls.Add(Note("Remettre : la console la récupère avec Paramètres › Serveur › Récupérer.", 330));
            right.Controls.Add(delBtns, 0, 5);
            grid.Controls.Add(right, 1, 1);
            page.Controls.Add(grid);
            return page;
        }

        static ListView MakeList(string[] cols, int[] widths)
        {
            var l = new ListView { Dock = DockStyle.Fill, View = View.Details, FullRowSelect = true, HideSelection = false, BorderStyle = BorderStyle.None, HeaderStyle = ColumnHeaderStyle.Nonclickable };
            for (int i = 0; i < cols.Length; i++) l.Columns.Add(cols[i], widths[i]);
            return l;
        }

        void DrawConsole(object sender, DrawItemEventArgs e)
        {
            if (e.Index < 0) return;
            var c = consoles[e.Index];
            bool on = (e.State & DrawItemState.Selected) != 0;
            e.Graphics.FillRectangle(new SolidBrush(on ? Color.FromArgb(232, 246, 252) : Surface), e.Bounds);
            if (on) e.Graphics.FillRectangle(new SolidBrush(Accent), e.Bounds.X, e.Bounds.Y, 3, e.Bounds.Height);
            var linked = (bool)c["linked"];
            TextRenderer.DrawText(e.Graphics, c["name"].ToString() + (linked ? "" : "  (clé retirée)"), Font, new Point(e.Bounds.X + 10, e.Bounds.Y + 4), linked ? Color.Black : Danger);
        }

        async void RefreshConsoles()
        {
            if (!Configured(savesState)) return;
            savesState.Text = "Connexion au serveur…";
            savesState.ForeColor = Text2;
            var err = await tunnel.Open(settings.Ssh);
            if (err != null) { savesState.Text = err; savesState.ForeColor = Danger; return; }
            api.Port = tunnel.Port;
            try
            {
                var selected = consoleList.SelectedIndex >= 0 ? consoles[consoleList.SelectedIndex]["name"].ToString() : null;
                consoles = ((object[])await api.Get("/api/consoles")).Cast<Dictionary<string, object>>().ToList();
                consoleList.Items.Clear();
                foreach (var c in consoles) consoleList.Items.Add(c["name"]);
                savesState.Text = consoles.Count + " console" + (consoles.Count > 1 ? "s" : "") + " · " + settings.Url;
                if (consoles.Count > 0)
                {
                    int i = consoles.FindIndex(c => c["name"].ToString() == selected);
                    consoleList.SelectedIndex = i >= 0 ? i : 0;
                }
                else { savesList.Items.Clear(); deletedList.Items.Clear(); }
            }
            catch (Exception ex)
            {
                savesState.Text = "Le serveur ne répond pas (" + ex.Message + "). Mets-le à jour depuis la page Serveur.";
                savesState.ForeColor = Danger;
            }
        }

        string Selected { get { return consoleList.SelectedIndex >= 0 ? consoles[consoleList.SelectedIndex]["name"].ToString() : null; } }

        async Task LoadFiles()
        {
            var name = Selected;
            if (name == null) return;
            removeKeyBtn.Enabled = (bool)consoles[consoleList.SelectedIndex]["linked"];
            try
            {
                var files = (Dictionary<string, object>)await api.Get("/api/consoles/" + Api.Enc(name) + "/files");
                profiles = (Dictionary<string, object>)files["profiles"];
                savesList.Items.Clear();
                foreach (Dictionary<string, object> s in (object[])files["saves"])
                {
                    if (s["name"].ToString().EndsWith(".png")) continue;      // a save's picture
                    var d = Describe(s["name"].ToString());
                    var it = new ListViewItem(new[] { ProfileName(s["profile"].ToString()), d[0], d[1], Date(s["mtime"]), FileSize(s["size"]), s["previous"] != null ? "Oui" : "" });
                    it.Tag = s["path"].ToString();
                    savesList.Items.Add(it);
                }
                deletedList.Items.Clear();
                foreach (Dictionary<string, object> s in (object[])files["deleted"])
                {
                    if (s["name"].ToString().EndsWith(".png")) continue;
                    var d = Describe(s["name"].ToString());
                    var it = new ListViewItem(new[] { ProfileName(s["profile"].ToString()), d[0], d[1], Stamp(s["deleted"].ToString()), FileSize(s["size"]) });
                    it.Tag = s["path"].ToString();
                    deletedList.Items.Add(it);
                }
            }
            catch (Exception ex) { savesState.Text = ex.Message; savesState.ForeColor = Danger; }
        }

        string ProfileName(string id)
        {
            object p;
            if (profiles.TryGetValue(id, out p))
            {
                var d = p as Dictionary<string, object>;
                if (d != null && d.ContainsKey("name")) return d["name"].ToString();
            }
            return id == "admin" ? "Admin" : id;
        }

        // "Tetris.srm": the game and the kind of save (same names as on the console).
        static string[] Describe(string name)
        {
            var m = Regex.Match(name, @"^(.+)\.srm$");
            if (m.Success) return new[] { m.Groups[1].Value, "Sauvegarde du jeu" };
            m = Regex.Match(name, @"^(.+)\.state(\d*|\.auto)$");
            if (m.Success) return new[] { m.Groups[1].Value, "Sauvegarde rapide" + (m.Groups[2].Value == ".auto" ? " auto" : m.Groups[2].Value.Length > 0 ? " n° " + m.Groups[2].Value : "") };
            return new[] { name, "" };
        }
        static string Date(object ms)
        {
            return DateTimeOffset.FromUnixTimeMilliseconds(Convert.ToInt64(ms)).LocalDateTime.ToString("d MMM yyyy HH:mm", new System.Globalization.CultureInfo("fr-FR"));
        }
        static string Stamp(string s)
        {
            DateTime d;
            return DateTime.TryParseExact(s, "yyyyMMdd-HHmmss", null, System.Globalization.DateTimeStyles.None, out d)
                ? d.ToString("d MMM yyyy HH:mm", new System.Globalization.CultureInfo("fr-FR")) : s;
        }
        static string FileSize(object o)
        {
            long b = Convert.ToInt64(o);
            return b < 1024 ? b + " o" : b < 1048576 ? (b / 1024) + " Ko" : (b / 1048576.0).ToString("0.0") + " Mo";
        }

        async Task DownloadSelected(ListView list, string area)
        {
            if (list.SelectedItems.Count == 0 || Selected == null) return;
            var path = list.SelectedItems[0].Tag.ToString();
            if (area == "previous" && list.SelectedItems[0].SubItems[5].Text == "") { MessageBox.Show(this, "Pas de version précédente pour celle-ci."); return; }
            var dlg = new SaveFileDialog { FileName = path.Split('/').Last() };
            if (dlg.ShowDialog(this) != DialogResult.OK) return;
            try
            {
                File.WriteAllBytes(dlg.FileName, await api.Download("/api/consoles/" + Api.Enc(Selected) + "/download/" + area + "/" + Api.EncPath(path)));
            }
            catch (Exception ex) { MessageBox.Show(this, ex.Message, "maOS Serveur"); }
        }

        async Task Undelete()
        {
            if (deletedList.SelectedItems.Count == 0 || Selected == null) return;
            try
            {
                await api.Post("/api/consoles/" + Api.Enc(Selected) + "/undelete", new Dictionary<string, object> { { "path", deletedList.SelectedItems[0].Tag.ToString() } });
                await LoadFiles();
            }
            catch (Exception ex) { MessageBox.Show(this, ex.Message, "maOS Serveur"); }
        }

        async Task RemoveKey()
        {
            var name = Selected;
            if (name == null) return;
            if (MessageBox.Show(this, "Retirer la clé de " + name + " ? Elle ne pourra plus sauvegarder ni récupérer. Ses sauvegardes restent sur le serveur.",
                    "maOS Serveur", MessageBoxButtons.OKCancel, MessageBoxIcon.Warning) != DialogResult.OK) return;
            try { await api.Delete("/api/consoles/" + Api.Enc(name)); RefreshConsoles(); }
            catch (Exception ex) { MessageBox.Show(this, ex.Message, "maOS Serveur"); }
        }

        // ------------------------------------------------------- Serveur ----

        TextBox sshBox, urlBox, domainBox, log;
        Label serverState;

        Panel BuildServerPage()
        {
            var page = new Panel { Dock = DockStyle.Fill };
            var col = Column();
            col.Controls.Add(Title("Serveur"));
            col.Controls.Add(new Label { Text = "Accès SSH (un Host de ~/.ssh/config, ou utilisateur@adresse)", AutoSize = true, ForeColor = Text2 });
            sshBox = new TextBox { Width = 360, Text = settings.Ssh, Margin = new Padding(0, 4, 0, 10) };
            col.Controls.Add(sshBox);
            col.Controls.Add(new Label { Text = "Adresse pour les consoles (https://…)", AutoSize = true, ForeColor = Text2 });
            urlBox = new TextBox { Width = 360, Text = settings.Url, Margin = new Padding(0, 4, 0, 10) };
            col.Controls.Add(urlBox);
            var save = Btn("Enregistrer", true);
            save.Click += (s, e) => SaveSettings();
            col.Controls.Add(save);
            serverState = new Label { AutoSize = true, MaximumSize = new Size(700, 0), Margin = new Padding(0, 16, 0, 8), Font = new Font("Segoe UI Semibold", 10.5f) };
            col.Controls.Add(serverState);
            col.Controls.Add(Note("Installer ou mettre à jour copie le serveur maOS (inclus dans cette appli) sur la machine et le redémarre. " +
                "Le domaine n'est utile qu'à la première installation, si Caddy n'y est pas encore : il obtient alors le certificat HTTPS.", 700));
            var line = Line();
            line.Controls.Add(new Label { Text = "Domaine (facultatif)", AutoSize = true, ForeColor = Text2, Margin = new Padding(0, 12, 8, 0) });
            domainBox = new TextBox { Width = 260, Margin = new Padding(0, 8, 10, 0) };
            line.Controls.Add(domainBox);
            var install = Btn("Installer / mettre à jour", true);
            install.Click += async (s, e) => await InstallServer();
            line.Controls.Add(install);
            col.Controls.Add(line);
            log = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Width = 700, Height = 160, Font = new Font("Consolas", 9f), BackColor = Surface, Margin = new Padding(0, 8, 0, 0) };
            col.Controls.Add(log);
            page.Controls.Add(col);
            return page;
        }

        void SaveSettings()
        {
            var ssh = sshBox.Text.Trim();
            var url = urlBox.Text.Trim().TrimEnd('/');
            if (!SshTarget.IsMatch(ssh)) { Say(serverState, "Accès SSH : un nom comme maos-vps ou utilisateur@1.2.3.4.", true); return; }
            if (!Regex.IsMatch(url, @"^https://[A-Za-z0-9.-]+(:\d+)?$")) { Say(serverState, "Adresse : https://… (ex. https://maos.exemple.fr).", true); return; }
            settings.Ssh = ssh;
            settings.Url = url;
            settings.Save();
            tunnel.Dispose();
            RefreshServer();
        }

        static int AppServerVersion()
        {
            var m = Regex.Match(Resource("maos-server.py"), @"^VERSION = (\d+)", RegexOptions.Multiline);
            return m.Success ? int.Parse(m.Groups[1].Value) : 0;
        }

        static string Resource(string name)
        {
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            using (var r = new StreamReader(s)) return r.ReadToEnd();
        }

        async void RefreshServer()
        {
            if (string.IsNullOrEmpty(settings.Ssh)) { Say(serverState, "Indique comment joindre le serveur, puis Enregistrer.", false); return; }
            Say(serverState, "Connexion à " + settings.Ssh + "…", false);
            var r = await Shell.Ssh(settings.Ssh, "systemctl is-active maos-server; test -f /opt/maos-server/maos-server.py && echo installed; grep -m1 '^VERSION' /opt/maos-server/maos-server.py");
            if (r.Code == 255) { Say(serverState, "Injoignable : " + r.Message, true); return; }
            var active = r.Out.StartsWith("active");
            var m = Regex.Match(r.Out, @"VERSION = (\d+)");
            bool installed = r.Out.Contains("installed");
            int have = m.Success ? int.Parse(m.Groups[1].Value) : 1, mine = AppServerVersion();   // the first server had no number
            Say(serverState, !installed ?"Le serveur maOS n'est pas installé sur " + settings.Ssh + "."
                : (active ? "Le serveur maOS tourne" : "Le serveur maOS est arrêté") + " (version " + have + ")" +
                  (have < mine ? " : la version " + mine + " est disponible, mets-le à jour." : ", à jour."), !active || have < mine);
        }

        async Task InstallServer()
        {
            if (string.IsNullOrEmpty(settings.Ssh)) { Say(serverState, "Enregistre d'abord l'accès SSH.", true); return; }
            var domain = domainBox.Text.Trim();
            if (domain.Length > 0 && !Regex.IsMatch(domain, @"^[A-Za-z0-9.-]+$")) { Say(serverState, "Domaine : comme maos.exemple.fr.", true); return; }
            log.Text = "";
            var dir = Path.Combine(Path.GetTempPath(), "maos-server-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            try
            {
                var files = new[] { "maos-server.py", "install.sh" }.Select(n =>
                {
                    var f = Path.Combine(dir, n);
                    File.WriteAllText(f, Resource(n).Replace("\r\n", "\n"), new UTF8Encoding(false));
                    return f;
                }).ToList();
                Log("Copie du serveur vers " + settings.Ssh + "…");
                var mk = await Shell.Ssh(settings.Ssh, "mkdir -p maos-server");
                if (!mk.Ok) { Log(mk.Message); return; }
                var cp = await Shell.Scp(settings.Ssh, files, "maos-server");
                if (!cp.Ok) { Log(cp.Message); return; }
                Log("Installation…");
                var inst = await Shell.Ssh(settings.Ssh, "cd maos-server && sudo -n sh install.sh " + domain);
                Log(inst.Out.Trim());
                if (!inst.Ok) Log(inst.Err.Contains("password") ? "sudo demande un mot de passe : lance install.sh toi-même sur le serveur." : inst.Message);
                else Log("Fait.");
                tunnel.Dispose();
                RefreshServer();
            }
            finally { try { Directory.Delete(dir, true); } catch (Exception) { } }
        }

        void Log(string line)
        {
            log.AppendText(line.Replace("\n", "\r\n") + "\r\n");
        }
    }
}
