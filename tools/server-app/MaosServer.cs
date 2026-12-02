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
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        static extern bool SetProcessDPIAware();

        [STAThread]
        static void Main()
        {
            try { SetProcessDPIAware(); } catch (Exception) { }   // sharp on scaled screens (sizes use Look.S)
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
        readonly HttpClient http = new HttpClient { Timeout = TimeSpan.FromMinutes(20) };   // a DS game is hundreds of MB
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };
        public int Port;

        string Url(string path) { return "http://127.0.0.1:" + Port + path; }

        async Task<object> Send(HttpMethod method, string path, object body)
        {
            var req = new HttpRequestMessage(method, Url(path));
            if (method != HttpMethod.Get) req.Headers.Add("X-Maos-Admin", "1");
            if (body is byte[]) req.Content = new ByteArrayContent((byte[])body);
            else if (body != null) req.Content = new StringContent(json.Serialize(body), Encoding.UTF8, "application/json");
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
        public Task<object> Put(string path, byte[] data) { return Send(HttpMethod.Put, path, data); }

        public Task<byte[]> Download(string path)
        {
            return http.GetByteArrayAsync(Url(path));
        }

        public static string Enc(string s) { return Uri.EscapeDataString(s); }
        public static string EncPath(string p) { return string.Join("/", p.Split('/').Select(Enc)); }
    }

    // ----------------------------------------------------------- The look ----
    // maOS's ("Doux", ui/css/brand.css): light, calm, one blue, very rounded.

    static class Look
    {
        public static float K = 1f;                       // screen scale (DPI / 96)
        public static int S(float v) { return (int)Math.Round(v * K); }

        public static readonly Color Bg = Color.FromArgb(244, 245, 248);
        public static readonly Color Surface = Color.White;
        public static readonly Color Surface2 = Color.FromArgb(238, 240, 244);
        public static readonly Color Text = Color.FromArgb(29, 32, 40);
        public static readonly Color Text2 = Color.FromArgb(107, 112, 128);
        public static readonly Color Text3 = Color.FromArgb(164, 168, 180);
        public static readonly Color Line = Color.FromArgb(232, 233, 237);
        public static readonly Color Accent = Color.FromArgb(54, 185, 232);
        public static readonly Color AccentText = Color.FromArgb(29, 127, 166);
        public static readonly Color Danger = Color.FromArgb(239, 90, 90);
        public static readonly Color DangerText = Color.FromArgb(177, 58, 58);
        public static readonly Color Ok = Color.FromArgb(52, 194, 122);

        public static Font Font(float pt, bool bold)
        {
            return new Font(bold ? "Segoe UI Semibold" : "Segoe UI", pt);
        }

        public static System.Drawing.Drawing2D.GraphicsPath Round(RectangleF r, float radius)
        {
            var p = new System.Drawing.Drawing2D.GraphicsPath();
            float d = Math.Min(radius * 2, Math.Min(r.Width, r.Height));
            if (d <= 0) { p.AddRectangle(r); return p; }
            p.AddArc(r.X, r.Y, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }

        public static void Smooth(Graphics g)
        {
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
        }

        /// <summary>The maOS logo: four buttons, the top one blue.</summary>
        public static void Logo(Graphics g, RectangleF r)
        {
            Smooth(g);
            float u = Math.Min(r.Width, r.Height) / 40f, x = r.X, y = r.Y;
            Action<float, float, Color> dot = (cx, cy, c) => { using (var b = new SolidBrush(c)) g.FillEllipse(b, x + (cx - 6) * u, y + (cy - 6) * u, 12 * u, 12 * u); };
            dot(20, 8, Accent); dot(8, 20, Text); dot(32, 20, Text); dot(20, 32, Text);
        }
    }

    /// <summary>A white rounded card; its children sit on white.</summary>
    class Card : FlowLayoutPanel
    {
        public Card(int width)
        {
            FlowDirection = FlowDirection.TopDown;
            WrapContents = false;
            AutoSize = true;
            AutoSizeMode = AutoSizeMode.GrowAndShrink;
            MinimumSize = new Size(width, 0);
            MaximumSize = new Size(width, 0);
            Padding = new Padding(Look.S(6), Look.S(4), Look.S(6), Look.S(4));
            Margin = new Padding(0, 0, 0, Look.S(20));
            BackColor = Look.Bg;
            DoubleBuffered = true;
        }

        protected override void OnPaintBackground(PaintEventArgs e)
        {
            e.Graphics.Clear(Look.Bg);
            Look.Smooth(e.Graphics);
            using (var b = new SolidBrush(Look.Surface))
            using (var p = Look.Round(new RectangleF(0, 0, Width - 1, Height - 1), Look.S(20)))
                e.Graphics.FillPath(b, p);
        }
    }

    /// <summary>A row of a card: a title, a quieter line under it, controls on the right.</summary>
    class Row : Panel
    {
        public readonly Label Title = new Label { AutoSize = true, BackColor = Look.Surface, ForeColor = Look.Text, UseMnemonic = false };
        public readonly Label Sub = new Label { AutoSize = true, BackColor = Look.Surface, ForeColor = Look.Text2, UseMnemonic = false };
        public readonly FlowLayoutPanel Right = new FlowLayoutPanel { AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, WrapContents = false, BackColor = Look.Surface, FlowDirection = FlowDirection.RightToLeft };
        public bool Separator;

        public Row(int width, string title, string sub)
        {
            Width = width - Look.S(12);
            Height = Look.S(sub == null ? 60 : 70);
            BackColor = Look.Surface;
            Margin = Padding.Empty;
            Title.Font = Look.Font(11f, false);
            Sub.Font = Look.Font(9.5f, false);
            Title.Text = title;
            Sub.Text = sub ?? "";
            Sub.Visible = sub != null;
            Controls.Add(Title);
            Controls.Add(Sub);
            Controls.Add(Right);
            Right.BringToFront();                         // its buttons above the texts
            Layout += (s, e) => Place();
            Right.SizeChanged += (s, e) => Place();          // its size is known only once its controls are in
            Title.SizeChanged += (s, e) => Place();
            Sub.SizeChanged += (s, e) => Place();
        }

        void Place()
        {
            Right.Location = new Point(Width - Right.Width - Look.S(14), (Height - Right.Height) / 2);
            int textH = Title.Height + (Sub.Visible ? Sub.Height : 0);
            Title.Location = new Point(Look.S(16), (Height - textH) / 2);
            Sub.Location = new Point(Look.S(16), Title.Bottom);
            Title.MaximumSize = Sub.MaximumSize = new Size(Math.Max(Look.S(80), Right.Left - Look.S(28)), 0);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            if (Separator) using (var p = new Pen(Look.Line)) e.Graphics.DrawLine(p, Look.S(16), 0, Width - Look.S(16), 0);
        }
    }

    enum PillKind { Primary, Quiet, Danger }

    /// <summary>maOS's button: a pill, blue for the main action.</summary>
    class Pill : Control
    {
        public PillKind Kind;
        bool hover, down;

        public Pill(string text, PillKind kind, bool small)
        {
            Text = text;
            Kind = kind;
            Font = Look.Font(small ? 9.5f : 10.5f, kind == PillKind.Primary);
            Height = Look.S(small ? 36 : 44);
            Width = TextRenderer.MeasureText(text, Font).Width + Look.S(small ? 32 : 44);
            Cursor = Cursors.Hand;
            Margin = new Padding(Look.S(8), 0, 0, 0);
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
        }

        public void SetText(string text)
        {
            Text = text;
            Width = TextRenderer.MeasureText(text, Font).Width + (Height < Look.S(40) ? Look.S(32) : Look.S(44));
            Invalidate();
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = down = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { down = true; Invalidate(); base.OnMouseDown(e); }
        // Its own click: on release over it (a standard click got lost inside rows).
        public event EventHandler Pressed;
        protected override void OnMouseUp(MouseEventArgs e)
        {
            bool was = down;
            down = false;
            Invalidate();
            base.OnMouseUp(e);
            if (was && Enabled && e.Button == MouseButtons.Left && ClientRectangle.Contains(e.Location) && Pressed != null) Pressed(this, EventArgs.Empty);
        }
        protected override void OnEnabledChanged(EventArgs e) { Invalidate(); base.OnEnabledChanged(e); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            Look.Smooth(g);
            Color fill = Kind == PillKind.Primary ? Look.Accent : Look.Surface2;
            Color text = Kind == PillKind.Primary ? Color.White : Kind == PillKind.Danger ? Look.DangerText : Look.Text;
            if (!Enabled) { fill = Look.Surface2; text = Look.Text3; }
            else if (down) fill = ControlPaint.Dark(fill, 0.08f);
            else if (hover) fill = ControlPaint.Dark(fill, 0.03f);
            using (var b = new SolidBrush(fill))
            using (var p = Look.Round(new RectangleF(0, 0, Width - 1, Height - 1), Height / 2f))
                g.FillPath(b, p);
            TextRenderer.DrawText(g, Text, Font, ClientRectangle, text, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        }
    }

    /// <summary>A text field: a soft rounded box, a hint while empty.</summary>
    class Field : Panel
    {
        public readonly TextBox Box = new TextBox { BorderStyle = BorderStyle.None, BackColor = Look.Surface2, ForeColor = Look.Text };

        [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
        static extern IntPtr SendMessage(IntPtr h, int msg, IntPtr w, string l);

        public Field(int width, string hint)
        {
            Width = width;
            Height = Look.S(40);
            BackColor = Look.Surface;
            Margin = new Padding(Look.S(8), 0, 0, 0);
            Box.Font = Look.Font(10.5f, false);
            Box.Width = width - Look.S(32);
            Box.Location = new Point(Look.S(16), (Height - Box.PreferredHeight) / 2);
            Controls.Add(Box);
            Box.HandleCreated += (s, e) => SendMessage(Box.Handle, 0x1501, (IntPtr)1, hint);   // EM_SETCUEBANNER
            Click += (s, e) => Box.Focus();
            DoubleBuffered = true;
        }

        public override string Text { get { return Box.Text; } set { Box.Text = value; } }

        protected override void OnPaint(PaintEventArgs e)
        {
            Look.Smooth(e.Graphics);
            using (var b = new SolidBrush(Look.Surface2))
            using (var p = Look.Round(new RectangleF(0, 0, Width - 1, Height - 1), Look.S(12)))
                e.Graphics.FillPath(b, p);
        }
    }

    /// <summary>maOS's segmented control: the choice on a white pill.</summary>
    class Segmented : Control
    {
        public readonly List<string> Items = new List<string>();
        public int Selected;
        public event Action<int> Picked;

        public Segmented()
        {
            Font = Look.Font(10.5f, false);
            Height = Look.S(44);
            Cursor = Cursors.Hand;
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint, true);
        }

        public void Fit()
        {
            Width = Items.Sum(i => TextRenderer.MeasureText(i, Look.Font(10.5f, true)).Width + Look.S(40)) + Look.S(8);
            Invalidate();
        }

        Rectangle Seg(int i)
        {
            int x = Look.S(4);
            for (int j = 0; j < i; j++) x += TextRenderer.MeasureText(Items[j], Look.Font(10.5f, true)).Width + Look.S(40);
            return new Rectangle(x, Look.S(4), TextRenderer.MeasureText(Items[i], Look.Font(10.5f, true)).Width + Look.S(40), Height - Look.S(8));
        }

        protected override void OnMouseClick(MouseEventArgs e)
        {
            for (int i = 0; i < Items.Count; i++)
                if (Seg(i).Contains(e.Location)) { Selected = i; Invalidate(); if (Picked != null) Picked(i); }
            base.OnMouseClick(e);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(Parent != null ? Parent.BackColor : Look.Bg);
            Look.Smooth(g);
            using (var b = new SolidBrush(Look.Surface2))
            using (var p = Look.Round(new RectangleF(0, 0, Width - 1, Height - 1), Height / 2f))
                g.FillPath(b, p);
            for (int i = 0; i < Items.Count; i++)
            {
                var r = Seg(i);
                bool on = i == Selected;
                if (on)
                    using (var b = new SolidBrush(Look.Surface))
                    using (var p = Look.Round(r, r.Height / 2f))
                        g.FillPath(b, p);
                TextRenderer.DrawText(g, Items[i], Look.Font(10.5f, on), r, on ? Look.Text : Look.Text2, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
            }
        }
    }

    class LogoMark : Control
    {
        public LogoMark(int size)
        {
            Size = new Size(size, size);
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint, true);
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.Clear(Parent != null ? Parent.BackColor : Look.Bg);
            Look.Logo(e.Graphics, new RectangleF(1, 1, Width - 2, Height - 2));
        }
    }

    // ------------------------------------------------------------- Lookup ----
    // A game file's info and pictures, found by itself (tools/pack-game.ps1's
    // way): its CRC32 in the libretro database's No-Intro list gives its exact
    // title, then the year and players (same database), and its box art, title
    // screen and screenshot from libretro-thumbnails (the pictures RetroArch
    // shows). Unknown checksum (a hack, a renamed dump): the file's name is
    // tried against the same list. The lists are cached in
    // %LOCALAPPDATA%\maOS\cache.

    class GameInfo
    {
        public string Title;               // No-Intro's, e.g. "Tetris (World) (Rev 1)"; null: not found
        public string Name;                // what maOS shows: "Tetris"
        public string Year, Players;
        public byte[] Cover, TitleScreen, Snap;
    }

    static class Lookup
    {
        static readonly Dictionary<string, string> Systems = new Dictionary<string, string> {
            { "nes", "Nintendo - Nintendo Entertainment System" }, { "gb", "Nintendo - Game Boy" }, { "gbc", "Nintendo - Game Boy Color" },
            { "md", "Sega - Mega Drive - Genesis" }, { "sms", "Sega - Master System - Mark III" }, { "gg", "Sega - Game Gear" },
            { "nds", "Nintendo - Nintendo DS" }, { "gba", "Nintendo - Game Boy Advance" }, { "snes", "Nintendo - Super Nintendo Entertainment System" } };
        static readonly HttpClient http;

        static Lookup()
        {
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            http = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
            http.DefaultRequestHeaders.UserAgent.ParseAdd("maOS-Serveur");
        }

        static string Cache
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "maOS", "cache"); }
        }

        static uint[] table;
        static string Crc(byte[] d, int start)
        {
            if (table == null)
            {
                table = new uint[256];
                for (uint i = 0; i < 256; i++) { uint c = i; for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320u ^ (c >> 1) : c >> 1; table[i] = c; }
            }
            uint x = 0xFFFFFFFFu;
            for (int i = start; i < d.Length; i++) x = table[(x ^ d[i]) & 0xFF] ^ (x >> 8);
            return (x ^ 0xFFFFFFFFu).ToString("X8");
        }

        static async Task<string> Dat(string kind, string system)
        {
            Directory.CreateDirectory(Cache);
            var file = Path.Combine(Cache, kind + " - " + system + ".dat");
            if (!File.Exists(file))
            {
                var url = "https://raw.githubusercontent.com/libretro/libretro-database/master/metadat/" + kind + "/" + Uri.EscapeDataString(system + ".dat");
                File.WriteAllBytes(file, await http.GetByteArrayAsync(url));
            }
            return File.ReadAllText(file);
        }

        // The "game ( ... )" block holding one of the checksums.
        static string BlockByCrc(string text, IEnumerable<string> crcs)
        {
            foreach (var crc in crcs)
            {
                int at = text.IndexOf("crc " + crc, StringComparison.OrdinalIgnoreCase);
                if (at < 0) continue;
                int start = text.LastIndexOf("game (", at, StringComparison.Ordinal);
                return start < 0 ? null : text.Substring(start, at - start);
            }
            return null;
        }

        // Every block of a title, any region ("Tetris" -> "Tetris (World)", "Tetris (Japan)"...).
        static List<string> BlocksByTitle(string text, string baseTitle)
        {
            var blocks = new List<string>();
            if (string.IsNullOrEmpty(baseTitle)) return blocks;
            int at = 0;
            while ((at = text.IndexOf("\"" + baseTitle + " (", at, StringComparison.OrdinalIgnoreCase)) >= 0)
            {
                int start = text.LastIndexOf("game (", at, StringComparison.Ordinal);
                int end = text.IndexOf("\n)", at, StringComparison.Ordinal);
                if (end < 0) end = text.Length;
                if (start >= 0) blocks.Add(text.Substring(start, end - start));
                at = end;
            }
            return blocks;
        }

        static string Field(string block, string field)
        {
            if (block == null) return null;
            var m = Regex.Match(block, @"(?m)^\s*" + field + @"\s+(?:""([^""]*)""|(\S+))");
            return !m.Success ? null : m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Value;
        }

        public static string BaseTitle(string title)
        {
            return Regex.Replace(Regex.Replace(title, @"\s*\([^)]*\)", ""), @"\s*\[[^\]]*\]", "").Trim();
        }

        /// <summary>What can be found for this game file; never throws (no network: just less).</summary>
        public static async Task<GameInfo> Find(string fileName, string platform, byte[] rom)
        {
            var info = new GameInfo();
            string system;
            if (!Systems.TryGetValue(platform, out system)) return info;
            try
            {
                var crcs = new List<string> { Crc(rom, 0) };
                // A NES file starts with a 16-byte header the database may leave out.
                if (platform == "nes" && rom.Length > 16 && rom[0] == 0x4E && rom[1] == 0x45 && rom[2] == 0x53) crcs.Add(Crc(rom, 16));
                // A Super Nintendo dump may carry a 512-byte copier header the database leaves out.
                if (platform == "snes" && rom.Length % 1024 == 512) crcs.Add(Crc(rom, 512));
                var noIntro = await Dat("no-intro", system);
                var block = BlockByCrc(noIntro, crcs);
                if (block == null)                // unknown checksum: by the file's name
                {
                    var guess = BaseTitle(Path.GetFileNameWithoutExtension(fileName)).Replace('_', ' ');
                    var m = Regex.Match(guess, @"^(The|A|An) (.+)$", RegexOptions.IgnoreCase);
                    foreach (var t in new[] { guess, m.Success ? m.Groups[2].Value + ", " + m.Groups[1].Value : null })
                    {
                        var all = BlocksByTitle(noIntro, t);
                        block = all.FirstOrDefault(b => Regex.IsMatch(b, @"\((World|Europe|USA)")) ?? all.FirstOrDefault();
                        if (block != null) break;
                    }
                }
                info.Title = Field(block, "name");
                if (info.Title == null) return info;
                var baseTitle = BaseTitle(info.Title);
                info.Name = Regex.Replace(baseTitle, @"^(.+), (The|A|An)$", "$2 $1");   // "Legend of Zelda, The" -> "The Legend of Zelda"

                // Year and players: this version, else another of the same game.
                Func<string, string, Task<string>> get = async (kind, field) =>
                {
                    try
                    {
                        var text = await Dat(kind, system);
                        var v = Field(BlockByCrc(text, crcs), field);
                        if (v != null) return v;
                        foreach (var b in BlocksByTitle(text, baseTitle)) { v = Field(b, field); if (v != null) return v; }
                    }
                    catch (Exception) { }
                    return null;
                };
                info.Year = await get("releaseyear", "releaseyear");
                var users = await get("maxusers", "users");
                int n;
                if (users != null && int.TryParse(users, out n)) info.Players = n > 1 ? "1 à " + n : "1";

                // Pictures: libretro-thumbnails names them after the No-Intro title.
                var repo = system.Replace(' ', '_');
                var name = Regex.Replace(info.Title, @"[&*/:`<>?\\|""]", "_") + ".png";
                Func<string, Task<byte[]>> thumb = async folder =>
                {
                    try { return await http.GetByteArrayAsync("https://raw.githubusercontent.com/libretro-thumbnails/" + repo + "/master/" + folder + "/" + Uri.EscapeDataString(name)); }
                    catch (Exception) { return null; }
                };
                info.Cover = await thumb("Named_Boxarts");
                info.TitleScreen = await thumb("Named_Titles");
                info.Snap = await thumb("Named_Snaps");
                if (info.Cover == null) info.Cover = info.TitleScreen;   // no box art: the title screen stands in
            }
            catch (Exception) { /* no network or no list: the game goes without */ }
            return info;
        }
    }

    // ------------------------------------------------------------- Window ----

    class MainForm : Form
    {
        static readonly Regex ConsoleName = new Regex("^[a-z0-9][a-z0-9-]{0,31}$");
        static readonly Regex SshTarget = new Regex(@"^[A-Za-z0-9_.@-]+$");
        static readonly System.Globalization.CultureInfo Fr = new System.Globalization.CultureInfo("fr-FR");

        readonly Settings settings = Settings.Load();
        readonly Tunnel tunnel = new Tunnel();
        readonly Api api = new Api();
        readonly Segmented tabs = new Segmented();
        readonly FlowLayoutPanel page = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true, BackColor = Look.Bg };
        readonly Timer poll = new Timer { Interval = 2500 };
        int W;                                         // the column's width
        int current = -1;
        const int TabConsole = 0, TabLibrary = 1, TabSaves = 2, TabServer = 3;

        public MainForm()
        {
            using (var g = CreateGraphics()) Look.K = g.DpiX / 96f;
            W = Look.S(720);
            Text = "maOS Serveur";
            Font = Look.Font(10.5f, false);
            BackColor = Look.Bg;
            ForeColor = Look.Text;
            AutoScaleMode = AutoScaleMode.None;
            ClientSize = new Size(Look.S(860), Look.S(700));
            MinimumSize = new Size(Look.S(800), Look.S(480));
            var screen = Screen.PrimaryScreen.WorkingArea;          // never taller than the screen
            if (Height > screen.Height - Look.S(24)) Height = screen.Height - Look.S(24);
            Location = new Point(screen.X + (screen.Width - Width) / 2, screen.Y + (screen.Height - Height) / 2);
            StartPosition = FormStartPosition.Manual;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }

            // Top: the logo and the name, then the three parts.
            var top = new Panel { Dock = DockStyle.Top, Height = Look.S(150), BackColor = Look.Bg };
            var logo = new LogoMark(Look.S(34)) { Location = new Point(Look.S(70), Look.S(30)) };
            var name = new Label { Text = "maOS Serveur", Font = Look.Font(17f, true), AutoSize = true, BackColor = Look.Bg, Location = new Point(Look.S(116), Look.S(28)) };
            tabs.Items.AddRange(new[] { "Console", "Bibliothèque", "Sauvegardes", "Serveur" });
            tabs.Fit();
            tabs.Location = new Point(Look.S(70), Look.S(88));
            tabs.Picked += i => ShowTab(i);
            top.Controls.AddRange(new Control[] { logo, name, tabs });
            page.Padding = new Padding(Look.S(70), Look.S(6), Look.S(70), Look.S(30));
            Controls.Add(page);
            Controls.Add(top);

            poll.Tick += async (s, e) => { if (current == 0) await PollConsole(); };
            poll.Start();
            FormClosed += (s, e) => { poll.Stop(); tunnel.Dispose(); };
            Shown += (s, e) => ShowTab(Configured ? TabConsole : TabServer);
        }

        bool Configured { get { return !string.IsNullOrEmpty(settings.Ssh) && !string.IsNullOrEmpty(settings.Url); } }

        void ShowTab(int i)
        {
            current = i;
            tabs.Selected = i;
            tabs.Invalidate();
            page.SuspendLayout();
            foreach (Control c in page.Controls.Cast<Control>().ToList()) c.Dispose();
            page.Controls.Clear();
            page.ResumeLayout();
            if (i == 0) { consoleSeen = null; BuildConsole(); }
            if (i == TabLibrary) BuildLibrary();
            if (i == TabSaves) BuildSaves();
            if (i == TabServer) BuildServer();
        }

        Label Heading(string text)
        {
            return new Label { Text = text, Font = Look.Font(9f, true), ForeColor = Look.Text3, AutoSize = true, Margin = new Padding(Look.S(4), Look.S(6), 0, Look.S(8)) };
        }

        Label Message()
        {
            return new Label { AutoSize = true, MaximumSize = new Size(W, 0), Margin = new Padding(Look.S(4), 0, 0, Look.S(16)), Font = Look.Font(10f, false), UseMnemonic = false };
        }

        static void Say(Label l, string text, bool error)
        {
            l.Text = text;
            l.ForeColor = error ? Look.DangerText : Look.AccentText;
        }

        Card AddCard(params Row[] rows)
        {
            var c = new Card(W);
            for (int i = 0; i < rows.Length; i++) { rows[i].Separator = i > 0; c.Controls.Add(rows[i]); }
            page.Controls.Add(c);
            return c;
        }

        // ------------------------------------------------------- Console ----

        string consoleSerial, consoleSeen;          // the console plugged in; what is on screen
        bool linking;

        void BuildConsole()
        {
            if (!Configured)
            {
                var row = new Row(W, "Aucun serveur", "Indique-le d'abord.");
                var go = new Pill("Choisir le serveur", PillKind.Primary, true);
                go.Pressed += (s, e) => ShowTab(TabServer);
                row.Right.Controls.Add(go);
                AddCard(row);
                return;
            }
            var wait = new Row(W, "Recherche de la console…", null);
            AddCard(wait);
            var t = PollConsole();
        }

        async Task PollConsole()
        {
            if (linking || !Configured) return;
            var r = await Shell.Adb("devices -l");
            string state, model = null;
            consoleSerial = null;
            if (!r.Ok) state = "no-adb";
            else
            {
                var lines = r.Out.Split('\n').Select(l => l.Trim()).Where(l => Regex.IsMatch(l, @"\sdevice(\s|$)")).ToList();
                if (lines.Count == 0) state = "none";
                else if (lines.Count > 1) state = "many";
                else
                {
                    var serial = lines[0].Split(' ')[0];
                    var m = Regex.Match(lines[0], @"model:(\S+)");
                    model = m.Success ? m.Groups[1].Value.Replace('_', ' ') : serial;
                    var maos = await Shell.Adb("-s " + serial + " shell pm path com.maos.launcher");
                    if (maos.Out.Contains("package:")) { state = "ok"; consoleSerial = serial; } else state = "no-maos";
                }
            }
            var seen = state + "|" + model;
            if (seen == consoleSeen || current != 0 || linking) return;
            consoleSeen = seen;
            page.Controls.Clear();
            switch (state)
            {
                case "no-adb": AddCard(new Row(W, "Outils Android manquants", "Installe adb (Android platform-tools).")); break;
                case "none": AddCard(new Row(W, "Branche la console", "Avec un câble USB.")); break;
                case "many": AddCard(new Row(W, "Plusieurs appareils branchés", "N'en garde qu'un.")); break;
                case "no-maos": AddCard(new Row(W, model, "maOS n'est pas installé dessus.")); break;
                default: ConsoleCard(model); break;
            }
        }

        void ConsoleCard(string model)
        {
            var head = new Row(W, model, "Branchée");
            head.Sub.ForeColor = Look.Ok;
            var nameRow = new Row(W, "Nom", null);
            var field = new Field(Look.S(260), "salon, chambre…");
            nameRow.Right.Controls.Add(field);
            AddCard(head, nameRow);

            var actions = new FlowLayoutPanel { AutoSize = true, WrapContents = false, Margin = new Padding(0, 0, 0, Look.S(14)), BackColor = Look.Bg };
            var link = new Pill("Relier au serveur", PillKind.Primary, false) { Margin = Padding.Empty };
            var unlink = new Pill("Délier", PillKind.Quiet, false) { Margin = new Padding(Look.S(10), 0, 0, 0) };
            actions.Controls.AddRange(new Control[] { link, unlink });
            page.Controls.Add(actions);
            var msg = Message();
            page.Controls.Add(msg);

            link.Pressed += async (s, e) =>
            {
                var name = Slug(field.Text);
                if (name.Length == 0) { Say(msg, "Donne un nom à la console.", true); return; }
                link.Enabled = false;
                linking = true;
                Say(msg, "Un instant…", false);
                var err = await Link(name);
                Say(msg, err ?? "C'est fait : « " + name + " » sauvegarde ses parties sur le serveur.", err != null);
                linking = false;
                link.Enabled = true;
            };
            unlink.Pressed += async (s, e) =>
            {
                if (consoleSerial == null) return;
                var r = await Shell.Adb("-s " + consoleSerial + " shell am start -n com.maos.launcher/.MainActivity --ez maos_server_forget true");
                Say(msg, r.Ok ? "La console ne sauvegarde plus sur le serveur." : r.Message, !r.Ok);
            };
        }

        /// <summary>"Salon de Léa" -> "salon-de-lea": the name the server takes.</summary>
        static string Slug(string s)
        {
            var d = (s ?? "").Trim().ToLowerInvariant().Normalize(NormalizationForm.FormD);
            var b = new StringBuilder();
            foreach (var c in d)
            {
                if (System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.NonSpacingMark) continue;
                b.Append(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' ? c : '-');
            }
            var r = Regex.Replace(b.ToString(), "-+", "-").Trim('-');
            return r.Length > 32 ? r.Substring(0, 32).Trim('-') : r;
        }

        /// <summary>Key made on the server, sent to the console; null when it worked.</summary>
        async Task<string> Link(string name)
        {
            if (consoleSerial == null || !ConsoleName.IsMatch(name)) return "Console ou nom invalide.";
            var list = await Shell.Ssh(settings.Ssh, "sudo -n maos-server list");
            if (!list.Ok) return "Le serveur ne répond pas.";
            if (Regex.IsMatch(list.Out, "^" + Regex.Escape(name) + @"\s", RegexOptions.Multiline))
            {
                if (MessageBox.Show(this, "« " + name + " » existe déjà sur le serveur.\nLa relier à nouveau ? Ses sauvegardes restent.",
                        "maOS Serveur", MessageBoxButtons.OKCancel) != DialogResult.OK) return "Annulé.";
                await Shell.Ssh(settings.Ssh, "sudo -n maos-server remove " + name);
            }
            var add = await Shell.Ssh(settings.Ssh, "sudo -n maos-server add " + name);
            var key = add.Out.Trim().Split('\n').Last().Trim();
            if (!add.Ok || !Regex.IsMatch(key, "^[A-Za-z0-9_-]{20,}$")) return "Le serveur n'a pas pu créer la clé.";
            var send = await Shell.Adb("-s " + consoleSerial + " shell am start -n com.maos.launcher/.MainActivity --es maos_server_url " + settings.Url + " --es maos_server_key " + key);
            return send.Ok ? null : "La console n'a pas reçu sa clé : rebranche-la et réessaie.";
        }

        // -------------------------------------------------- Bibliothèque ----
        // The family's games and apps on the server: every console sees them
        // in its Bibliothèque ("Sur le serveur") and installs them over Wi-Fi.

        static readonly Dictionary<string, string> RomPlatforms = new Dictionary<string, string> {
            { ".nes", "nes" }, { ".gb", "gb" }, { ".gbc", "gbc" }, { ".gba", "gba" }, { ".sfc", "snes" }, { ".smc", "snes" }, { ".md", "md" }, { ".gen", "md" }, { ".bin", "md" }, { ".sms", "sms" }, { ".gg", "gg" }, { ".nds", "nds" } };
        static readonly Dictionary<string, string> PlatformNames = new Dictionary<string, string> {
            { "nes", "NES" }, { "gb", "Game Boy" }, { "gbc", "Game Boy Color" }, { "gba", "Game Boy Advance" }, { "snes", "Super Nintendo" }, { "md", "Mega Drive" }, { "sms", "Master System" }, { "gg", "Game Gear" }, { "nds", "Nintendo DS" } };

        async Task<bool> Connect(Row wait)
        {
            if (!Configured) { wait.Title.Text = "Aucun serveur"; wait.Sub.Text = "Indique-le dans Serveur."; wait.Sub.Visible = true; return false; }
            var err = await tunnel.Open(settings.Ssh);
            if (err != null) { wait.Title.Text = "Le serveur ne répond pas"; return false; }
            api.Port = tunnel.Port;
            return true;
        }

        async void BuildLibrary()
        {
            var wait = new Row(W, "Connexion au serveur…", null);
            AddCard(wait);
            if (!await Connect(wait) || current != TabLibrary) return;
            object[] items;
            try { items = (object[])((Dictionary<string, object>)await api.Get("/api/library"))["items"]; }
            catch (Exception)
            {
                wait.Title.Text = "Le serveur doit être mis à jour";
                wait.Sub.Text = "Dans Serveur.";
                wait.Sub.Visible = true;
                return;
            }
            if (current != TabLibrary) return;
            page.SuspendLayout();
            page.Controls.Clear();
            var add = new Pill("Ajouter un jeu", PillKind.Primary, false) { Margin = new Padding(0, 0, 0, Look.S(18)) };
            add.Pressed += async (s, e) => await AddToLibrary();
            page.Controls.Add(add);
            if (items.Length == 0) AddCard(new Row(W, "Aucun jeu pour l'instant", "Les consoles les installeront depuis leur Bibliothèque."));
            else AddCard(items.Cast<Dictionary<string, object>>().Select(it =>
            {
                string sub;
                if ((string)it["kind"] == "app") sub = "Application";
                else
                {
                    string pf;
                    sub = PlatformNames.TryGetValue(it.ContainsKey("platform") ? it["platform"].ToString() : "", out pf) ? pf : "Jeu";
                    if (it.ContainsKey("year")) sub += " · " + it["year"];
                }
                var row = new Row(W, (string)it["name"], sub);
                var remove = new Pill("Retirer", PillKind.Danger, true);
                remove.Pressed += async (o, e) =>
                {
                    if (MessageBox.Show(this, "Retirer « " + it["name"] + " » du serveur ?\nLes consoles qui l'ont installé le gardent.",
                            "maOS Serveur", MessageBoxButtons.OKCancel) != DialogResult.OK) return;
                    try { await api.Delete("/api/library/" + Api.Enc((string)it["file"])); }
                    catch (Exception ex) { MessageBox.Show(this, ex.Message, "maOS Serveur"); }
                    ShowTab(TabLibrary);
                };
                row.Right.Controls.Add(remove);
                return row;
            }).ToArray());
            libraryMsg = Message();
            page.Controls.Add(libraryMsg);
            page.ResumeLayout();
        }

        Label libraryMsg;

        /// <summary>Picks games (a ROM or a .mgame) and apps (.mapp) and sends them to the server.</summary>
        async Task AddToLibrary()
        {
            var dlg = new OpenFileDialog
            {
                Multiselect = true,
                Title = "Ajouter des jeux",
                Filter = "Jeux et applis|*.mgame;*.mapp;" + string.Join(";", RomPlatforms.Keys.Select(k => "*" + k)) + "|Tous les fichiers|*.*",
            };
            if (dlg.ShowDialog(this) != DialogResult.OK) return;
            int sent = 0;
            foreach (var path in dlg.FileNames)
            {
                var ext = Path.GetExtension(path).ToLowerInvariant();
                string file;
                byte[] data;
                if (ext == ".mgame" || ext == ".mapp")
                {
                    file = Slug(Path.GetFileNameWithoutExtension(path)) + ext;
                    data = File.ReadAllBytes(path);
                }
                else if (RomPlatforms.ContainsKey(ext))
                {
                    var rom = File.ReadAllBytes(path);
                    Say(libraryMsg, "Recherche de " + Path.GetFileName(path) + "…", false);
                    var found = await Lookup.Find(Path.GetFileName(path), RomPlatforms[ext], rom);
                    var name = AskName(found.Name ?? GuessName(Path.GetFileNameWithoutExtension(path)), found);
                    if (name == null) continue;
                    var id = Slug(name);
                    if (id.Length == 0) continue;
                    file = id + ".mgame";
                    data = PackGame(id, name, RomPlatforms[ext], ext == ".gen" || ext == ".bin" ? ".md" : ext, rom, found);
                }
                else { Say(libraryMsg, Path.GetFileName(path) + " : ce n'est pas un jeu reconnu.", true); continue; }
                Say(libraryMsg, "Envoi de " + Path.GetFileName(path) + "…", false);
                try { await api.Put("/api/library/" + Api.Enc(file), data); sent++; }
                catch (Exception ex) { MessageBox.Show(this, Path.GetFileName(path) + " : " + ex.Message, "maOS Serveur"); }
            }
            if (sent > 0) ShowTab(TabLibrary);
            else if (libraryMsg != null) libraryMsg.Text = "";
        }

        /// <summary>"Tetris (World) (Rev 1)" -> "Tetris": the name without its No-Intro tags.</summary>
        static string GuessName(string file)
        {
            var s = Regex.Replace(file, @"\s*[\(\[][^\)\]]*[\)\]]", "").Replace('_', ' ').Trim();
            var m = Regex.Match(s, @"^(.*), (The|A|An|Le|La|Les)$");
            if (m.Success) s = m.Groups[2].Value + " " + m.Groups[1].Value;
            return s.Length > 0 ? Pretty(s) : file;
        }

        /// <summary>A game package (docs/PACKAGES.md) for a ROM: game.json, the game and the pictures found.</summary>
        static byte[] PackGame(string id, string name, string platform, string ext, byte[] rom, GameInfo found)
        {
            var meta = new Dictionary<string, object> { { "format", 1 }, { "id", id }, { "name", name }, { "platform", platform }, { "rom", id + ext } };
            if (found.Year != null) meta["year"] = found.Year;
            if (found.Players != null) meta["players"] = found.Players;
            var info = new JavaScriptSerializer().Serialize(meta);
            using (var ms = new MemoryStream())
            {
                using (var zip = new System.IO.Compression.ZipArchive(ms, System.IO.Compression.ZipArchiveMode.Create, true))
                {
                    using (var w = new StreamWriter(zip.CreateEntry("game.json").Open(), new UTF8Encoding(false))) w.Write(info);
                    Action<string, byte[]> add = (entry, bytes) => { if (bytes != null) using (var o = zip.CreateEntry(entry).Open()) o.Write(bytes, 0, bytes.Length); };
                    add(id + ext, rom);
                    add("cover.png", found.Cover);
                    add("title.png", found.TitleScreen);
                    add("snap.png", found.Snap);
                }
                return ms.ToArray();
            }
        }

        /// <summary>A small window: the box art found, the game's name to check; null when cancelled.</summary>
        string AskName(string guess, GameInfo found)
        {
            int pic = found.Cover != null ? Look.S(150) : 0, x = Look.S(24) + (pic > 0 ? pic + Look.S(20) : 0);
            using (var f = new Form { Text = "maOS Serveur", FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false,
                StartPosition = FormStartPosition.CenterParent, BackColor = Look.Bg, ClientSize = new Size(x + Look.S(416), Math.Max(Look.S(196), pic + Look.S(48))), ShowInTaskbar = false })
            {
                if (pic > 0)
                {
                    var box = new PictureBox { SizeMode = PictureBoxSizeMode.Zoom, Bounds = new Rectangle(Look.S(24), Look.S(24), pic, pic), BackColor = Look.Bg };
                    try { box.Image = Image.FromStream(new MemoryStream(found.Cover)); } catch (Exception) { }
                    f.Controls.Add(box);
                }
                var label = new Label { Text = "Nom du jeu", Font = Look.Font(12f, true), AutoSize = true, Location = new Point(x, Look.S(22)), BackColor = Look.Bg };
                var field = new Field(Look.S(392), "Nom du jeu") { Location = new Point(x, Look.S(62)), BackColor = Look.Bg, Text = guess };
                var what = new Label { AutoSize = true, ForeColor = found.Title != null ? Look.Text2 : Look.Text3, Font = Look.Font(9.5f, false), BackColor = Look.Bg,
                    Location = new Point(x + Look.S(4), Look.S(108)), MaximumSize = new Size(Look.S(392), 0), UseMnemonic = false,
                    Text = found.Title != null ? "Reconnu : " + found.Title + (found.Year != null ? " · " + found.Year : "") : "Pas reconnu : ni jaquette ni infos" };
                var ok = new Pill("Ajouter", PillKind.Primary, false) { Location = new Point(0, f.ClientSize.Height - Look.S(68)) };
                var cancel = new Pill("Annuler", PillKind.Quiet, false) { Location = new Point(0, f.ClientSize.Height - Look.S(68)) };
                ok.Left = x + Look.S(392) - ok.Width;
                cancel.Left = ok.Left - Look.S(10) - cancel.Width;
                f.Controls.Add(what);
                string result = null;
                ok.Pressed += (s, e) => { if (field.Text.Trim().Length > 0) { result = field.Text.Trim(); f.Close(); } };
                cancel.Pressed += (s, e) => f.Close();
                field.Box.KeyDown += (s, e) => { if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; if (field.Text.Trim().Length > 0) { result = field.Text.Trim(); f.Close(); } } };
                f.Controls.AddRange(new Control[] { label, field, ok, cancel });
                f.Shown += (s, e) => { field.Box.Focus(); field.Box.SelectAll(); };
                f.ShowDialog(this);
                return result;
            }
        }

        // --------------------------------------------------- Sauvegardes ----

        List<Dictionary<string, object>> consoles = new List<Dictionary<string, object>>();
        string chosen;

        async void BuildSaves()
        {
            if (!Configured) { AddCard(new Row(W, "Aucun serveur", "Indique-le dans Serveur.")); return; }
            var wait = new Row(W, "Connexion au serveur…", null);
            AddCard(wait);
            var err = await tunnel.Open(settings.Ssh);
            if (current != TabSaves) return;
            if (err != null) { wait.Title.Text = "Le serveur ne répond pas"; return; }
            api.Port = tunnel.Port;
            try
            {
                consoles = ((object[])await api.Get("/api/consoles")).Cast<Dictionary<string, object>>().ToList();
            }
            catch (Exception)
            {
                wait.Title.Text = "Le serveur doit être mis à jour";
                wait.Sub.Text = "Dans Serveur.";
                wait.Sub.Visible = true;
                return;
            }
            if (current != TabSaves) return;
            if (consoles.Count == 0) { wait.Title.Text = "Aucune console reliée"; return; }
            if (chosen == null || !consoles.Any(c => (string)c["name"] == chosen)) chosen = (string)consoles[0]["name"];
            await ShowConsoleSaves();
        }

        async Task ShowConsoleSaves()
        {
            Dictionary<string, object> files;
            try { files = (Dictionary<string, object>)await api.Get("/api/consoles/" + Api.Enc(chosen) + "/files"); }
            catch (Exception) { return; }
            if (current != TabSaves) return;
            var profiles = (Dictionary<string, object>)files["profiles"];
            var me = consoles.First(c => (string)c["name"] == chosen);
            page.SuspendLayout();
            page.Controls.Clear();

            if (consoles.Count > 1)
            {
                var pick = new Segmented { Margin = new Padding(0, 0, 0, Look.S(18)) };
                pick.Items.AddRange(consoles.Select(c => (string)c["name"]));
                pick.Selected = consoles.FindIndex(c => (string)c["name"] == chosen);
                pick.Fit();
                pick.Picked += async i => { chosen = (string)consoles[i]["name"]; await ShowConsoleSaves(); };
                page.Controls.Add(pick);
            }
            else page.Controls.Add(Heading(chosen.ToUpperInvariant()));

            // When it last reached the server and last sent a save (server 5+; by the server's clock).
            if (me.ContainsKey("seen"))
            {
                DateTimeOffset? seen = Iso(me["seen"]), up = Iso(me["upload"]);
                var contact = new Row(W, "Dernier contact : " + (seen == null ? "jamais" : When(seen.Value)),
                    "Dernière sauvegarde reçue : " + (up == null ? "jamais" : When(up.Value)));
                if ((bool)me["linked"] && (seen == null || DateTimeOffset.Now - seen.Value > TimeSpan.FromDays(7)))
                    contact.Sub.ForeColor = Look.DangerText;
                AddCard(contact);
            }

            var saves = ((object[])files["saves"]).Cast<Dictionary<string, object>>().Where(s => !((string)s["name"]).EndsWith(".png")).ToList();
            if (saves.Count == 0) AddCard(new Row(W, "Aucune sauvegarde", null));
            else AddCard(saves.Select(s =>
            {
                var d = Describe((string)s["name"]);
                var row = new Row(W, d[0], ProfileName(profiles, (string)s["profile"]) + " · " + When(s["mtime"]) + (d[1].Length > 0 ? " · " + d[1] : ""));
                var get = new Pill("Télécharger", PillKind.Quiet, true);
                get.Pressed += async (o, e) => await Download("saves", (string)s["path"]);
                row.Right.Controls.Add(get);
                if (s["previous"] != null)
                {
                    var before = new Pill("Version d'avant", PillKind.Quiet, true);
                    before.Pressed += async (o, e) => await Download("previous", (string)s["path"]);
                    row.Right.Controls.Add(before);
                }
                return row;
            }).ToArray());

            var deleted = ((object[])files["deleted"]).Cast<Dictionary<string, object>>().Where(s => !((string)s["name"]).EndsWith(".png")).ToList();
            if (deleted.Count > 0)
            {
                page.Controls.Add(Heading("SUPPRIMÉES SUR LA CONSOLE"));
                AddCard(deleted.Select(s =>
                {
                    var d = Describe((string)s["name"]);
                    var row = new Row(W, d[0], ProfileName(profiles, (string)s["profile"]) + " · supprimée le " + Stamp((string)s["deleted"]));
                    var back = new Pill("Remettre", PillKind.Quiet, true);
                    back.Pressed += async (o, e) =>
                    {
                        try { await api.Post("/api/consoles/" + Api.Enc(chosen) + "/undelete", new Dictionary<string, object> { { "path", s["path"] } }); }
                        catch (Exception ex) { MessageBox.Show(this, ex.Message, "maOS Serveur"); }
                        await ShowConsoleSaves();
                    };
                    row.Right.Controls.Add(back);
                    return row;
                }).ToArray());
            }

            if ((bool)me["linked"])
            {
                var remove = new Pill("Retirer cette console", PillKind.Danger, true) { Margin = new Padding(0, Look.S(4), 0, 0) };
                remove.Pressed += async (o, e) =>
                {
                    if (MessageBox.Show(this, "Retirer « " + chosen + " » ? Elle ne pourra plus sauvegarder.\nSes sauvegardes restent sur le serveur.",
                            "maOS Serveur", MessageBoxButtons.OKCancel) != DialogResult.OK) return;
                    try { await api.Delete("/api/consoles/" + Api.Enc(chosen)); } catch (Exception ex) { MessageBox.Show(this, ex.Message, "maOS Serveur"); }
                    ShowTab(TabSaves);
                };
                page.Controls.Add(remove);
            }
            else page.Controls.Add(new Label { Text = "Cette console a été retirée.", ForeColor = Look.Text2, AutoSize = true, Margin = new Padding(Look.S(4), 0, 0, 0) });
            page.ResumeLayout();
        }

        async Task Download(string area, string path)
        {
            var dlg = new SaveFileDialog { FileName = path.Split('/').Last() };
            if (dlg.ShowDialog(this) != DialogResult.OK) return;
            try { File.WriteAllBytes(dlg.FileName, await api.Download("/api/consoles/" + Api.Enc(chosen) + "/download/" + area + "/" + Api.EncPath(path))); }
            catch (Exception ex) { MessageBox.Show(this, ex.Message, "maOS Serveur"); }
        }

        static string ProfileName(Dictionary<string, object> profiles, string id)
        {
            object p;
            var d = profiles.TryGetValue(id, out p) ? p as Dictionary<string, object> : null;
            return d != null && d.ContainsKey("name") ? d["name"].ToString() : id == "admin" ? "Admin" : id;
        }

        // "tobu.state": the game ("Tobu") and the kind of save; the game's own save says nothing more.
        static string[] Describe(string name)
        {
            var m = Regex.Match(name, @"^(.+)\.(?:srm|sav)$");   // .sav: the DS's own save
            if (m.Success) return new[] { Pretty(m.Groups[1].Value), "" };
            m = Regex.Match(name, @"^(.+)\.state(\d*|\.auto)$");
            if (m.Success) return new[] { Pretty(m.Groups[1].Value), "sauvegarde rapide" };
            return new[] { name, "" };
        }
        static string Pretty(string s)
        {
            s = s.Replace('-', ' ').Replace('_', ' ');
            return s.Length > 0 ? char.ToUpper(s[0]) + s.Substring(1) : s;
        }
        static string When(object ms)
        {
            return When(DateTimeOffset.FromUnixTimeMilliseconds(Convert.ToInt64(ms)));
        }
        static string When(DateTimeOffset t)
        {
            var d = t.LocalDateTime;
            if (d.Date == DateTime.Today) return "aujourd'hui " + d.ToString("HH:mm");
            if (d.Date == DateTime.Today.AddDays(-1)) return "hier " + d.ToString("HH:mm");
            return d.ToString(d.Year == DateTime.Today.Year ? "d MMM HH:mm" : "d MMM yyyy", Fr);
        }
        // The server's times ("2026-12-01T13:08:07+01:00"; without an offset: taken as this PC's time), or null.
        static DateTimeOffset? Iso(object v)
        {
            DateTime d;
            return v is string && DateTime.TryParse((string)v, System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.AssumeLocal, out d) ? new DateTimeOffset(d) : (DateTimeOffset?)null;
        }
        static string Stamp(string s)
        {
            DateTime d;
            return DateTime.TryParseExact(s, "yyyyMMdd-HHmmss", null, System.Globalization.DateTimeStyles.None, out d) ? d.ToString("d MMM", Fr) : s;
        }

        // -------------------------------------------------------- Serveur ----

        void BuildServer()
        {
            var url = new Field(Look.S(320), "https://maos.exemple.fr") { Text = settings.Url };
            var ssh = new Field(Look.S(320), "maos-vps ou moi@1.2.3.4") { Text = settings.Ssh };
            var urlRow = new Row(W, "Adresse", null);
            urlRow.Right.Controls.Add(url);
            var sshRow = new Row(W, "Connexion SSH", null);
            sshRow.Right.Controls.Add(ssh);
            AddCard(urlRow, sshRow);
            var save = new Pill("Enregistrer", PillKind.Primary, false) { Margin = new Padding(0, 0, 0, Look.S(14)) };
            page.Controls.Add(save);
            var msg = Message();
            page.Controls.Add(msg);

            var status = new Row(W, "Serveur maOS", "…");
            var statusCard = AddCard(status);
            statusCard.Visible = Configured;

            save.Pressed += (s, e) =>
            {
                var u = url.Text.Trim().TrimEnd('/');
                var h = ssh.Text.Trim();
                if (!Regex.IsMatch(u, @"^https://[A-Za-z0-9.-]+(:\d+)?$")) { Say(msg, "L'adresse commence par https://", true); return; }
                if (!SshTarget.IsMatch(h)) { Say(msg, "Connexion SSH : comme maos-vps ou moi@1.2.3.4", true); return; }
                settings.Url = u;
                settings.Ssh = h;
                settings.Save();
                tunnel.Dispose();
                Say(msg, "Enregistré.", false);
                statusCard.Visible = true;
                var t = CheckServer(status, msg);
            };
            if (Configured) { var t = CheckServer(status, msg); }
        }

        async Task CheckServer(Row status, Label msg)
        {
            status.Sub.Text = "Vérification…";
            status.Sub.ForeColor = Look.Text2;
            status.Right.Controls.Clear();
            var r = await Shell.Ssh(settings.Ssh, "systemctl is-active maos-server; test -f /opt/maos-server/maos-server.py && echo installed; grep -m1 '^VERSION' /opt/maos-server/maos-server.py");
            if (current != TabServer) return;
            if (r.Code == 255) { status.Sub.Text = "Injoignable"; status.Sub.ForeColor = Look.DangerText; return; }
            bool installed = r.Out.Contains("installed"), active = r.Out.StartsWith("active");
            var m = Regex.Match(r.Out, @"VERSION = (\d+)");
            int have = m.Success ? int.Parse(m.Groups[1].Value) : 1, mine = AppServerVersion();   // the first server had no number
            Pill act = null;
            Field domain = null;
            if (!installed)
            {
                status.Sub.Text = "Pas installé";
                act = new Pill("Installer", PillKind.Primary, true);
                domain = new Field(Look.S(220), "domaine (si besoin)");
            }
            else if (have < mine) { status.Sub.Text = "Une mise à jour est prête"; act = new Pill("Mettre à jour", PillKind.Primary, true); }
            else if (!active) { status.Sub.Text = "Arrêté"; act = new Pill("Redémarrer", PillKind.Primary, true); }
            else { status.Sub.Text = "À jour"; status.Sub.ForeColor = Look.Ok; }
            if (act != null)
            {
                status.Right.Controls.Add(act);
                if (domain != null) status.Right.Controls.Add(domain);
                act.Pressed += async (s, e) =>
                {
                    act.Enabled = false;
                    status.Sub.Text = "Installation…";
                    var err = await Install(domain != null ? domain.Text.Trim() : "");
                    if (err != null) Say(msg, err, true); else msg.Text = "";
                    await CheckServer(status, msg);
                };
            }
            status.PerformLayout();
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

        /// <summary>Copies the server (inside this app) and runs its installer; null when it worked.</summary>
        async Task<string> Install(string domain)
        {
            if (domain.Length > 0 && !Regex.IsMatch(domain, @"^[A-Za-z0-9.-]+$")) return "Domaine : comme maos.exemple.fr";
            var dir = Path.Combine(Path.GetTempPath(), "maos-server-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            try
            {
                var files = new[] { "maos-server.py", "install.sh", "admin.html" }.Select(n =>
                {
                    var f = Path.Combine(dir, n);
                    File.WriteAllText(f, Resource(n).Replace("\r\n", "\n"), new UTF8Encoding(false));
                    return f;
                }).ToList();
                var mk = await Shell.Ssh(settings.Ssh, "mkdir -p maos-server");
                if (!mk.Ok) return "Le serveur ne répond pas.";
                var cp = await Shell.Scp(settings.Ssh, files, "maos-server");
                if (!cp.Ok) return "Copie impossible : " + cp.Message;
                var inst = await Shell.Ssh(settings.Ssh, "cd maos-server && sudo -n sh install.sh " + domain);
                tunnel.Dispose();
                if (inst.Ok) return null;
                return inst.Err.Contains("password") ? "Le compte du serveur doit pouvoir utiliser sudo sans mot de passe."
                    : "L'installation a échoué : " + inst.Message;
            }
            finally { try { Directory.Delete(dir, true); } catch (Exception) { } }
        }
    }
}
