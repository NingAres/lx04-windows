# Read Apple Music lyrics separately so lyric updates never hold the controls worker.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Drawing, UIAutomationClient, UIAutomationTypes, WindowsBase
$references = 'System.dll','System.Drawing.dll', [Windows.Automation.AutomationElement].Assembly.Location,
    [Windows.Automation.AutomationIdentifier].Assembly.Location, [Windows.Rect].Assembly.Location
Add-Type -ReferencedAssemblies $references -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Automation;

public static class AppleMusicLyrics {
    [StructLayout(LayoutKind.Sequential)]
    private struct Bounds { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out Bounds bounds);
    [DllImport("user32.dll")] private static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();

    public sealed class Lyrics {
        public string[] Lines = new string[0];
        public int First, Anchor;
        public int? Active;
        public bool Closed, Loading;
    }

    private static AutomationElement Find(AutomationElement root, string id) {
        return root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.AutomationIdProperty, id));
    }

    public static Lyrics Read(IntPtr window, string title, bool open) {
        var result = new Lyrics();
        var root = AutomationElement.FromHandle(window);
        var playing = Find(root, "LCD");
        if (playing == null || !playing.Current.Name.StartsWith(title, StringComparison.OrdinalIgnoreCase)) return result;
        var button = Find(root, "LyricsToggleButton");
        if (button == null || !button.Current.IsEnabled) return result;
        var toggle = (TogglePattern)button.GetCurrentPattern(TogglePattern.Pattern);
        if (toggle.Current.ToggleState == ToggleState.Off) {
            if (open) { toggle.Toggle(); result.Loading = true; }
            else result.Closed = true;
            return result;
        }
        var pane = Find(root, "TimeBasedLyrics");
        if (pane == null) return result;

        var cache = new CacheRequest();
        cache.Add(AutomationElement.NameProperty);
        cache.Add(AutomationElement.IsOffscreenProperty);
        cache.Add(AutomationElement.BoundingRectangleProperty);
        AutomationElementCollection controls;
        using (cache.Activate()) {
            controls = pane.FindAll(TreeScope.Descendants,
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button));
        }
        var text = new List<string>();
        var visible = new Dictionary<int, System.Windows.Rect>();
        foreach (AutomationElement item in controls) {
            var data = item.Cached;
            if (String.IsNullOrEmpty(data.Name) || data.Name.Length > 280) continue;
            if (!data.IsOffscreen && !data.BoundingRectangle.IsEmpty) {
                if (visible.Count == 0) result.Anchor = text.Count;
                visible.Add(text.Count, data.BoundingRectangle);
            }
            text.Add(data.Name);
        }
        if (visible.Count == 0) return result;

        // The timed lyric control exposes the words and screen bounds through UIA.
        // Read the contrast of those bounds to identify Apple's highlighted line.
        result.Active = ActiveLine(window, pane.Current.BoundingRectangle, visible);
        int center = result.Active ?? result.Anchor;
        result.First = Math.Max(0, center - 3);
        result.Lines = text.GetRange(result.First, Math.Min(8, text.Count - result.First)).ToArray();
        return result;
    }

    private static int Luma(byte[] pixels, int offset) {
        return (114 * pixels[offset] + 587 * pixels[offset + 1] + 299 * pixels[offset + 2]) / 1000;
    }

    private static int? ActiveLine(IntPtr window, System.Windows.Rect pane, Dictionary<int, System.Windows.Rect> rows) {
        Bounds bounds;
        if (IsIconic(window) || !GetWindowRect(window, out bounds)) return null;
        int width = bounds.Right - bounds.Left, height = bounds.Bottom - bounds.Top;
        if (width <= 0 || height <= 0 || width > 4096 || height > 3072 || pane.IsEmpty) return null;
        using (var screen = new Bitmap(width, height, PixelFormat.Format32bppRgb)) {
            using (var painter = Graphics.FromImage(screen)) {
                var dc = painter.GetHdc();
                try { if (!PrintWindow(window, dc, 2)) return null; }
                finally { painter.ReleaseHdc(dc); }
            }
            var crop = Rectangle.Intersect(new Rectangle(0, 0, width, height),
                new Rectangle((int)pane.X - bounds.Left, (int)pane.Y - bounds.Top,
                    (int)pane.Width, (int)pane.Height));
            if (crop.Width < 60 || crop.Height < 32) return null;
            var data = screen.LockBits(crop, ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
            try {
                var pixels = new byte[data.Stride * crop.Height];
                Marshal.Copy(data.Scan0, pixels, 0, pixels.Length);
                int best = 0, second = 0, index = -1;
                foreach (var row in rows) {
                    int top = (int)row.Value.Top - bounds.Top - crop.Top;
                    int bottom = (int)row.Value.Bottom - bounds.Top - crop.Top;
                    int score = Contrast(pixels, data.Stride, crop.Width, crop.Height, top, bottom);
                    if (score > best) { second = best; best = score; index = row.Key; }
                    else if (score > second) second = score;
                }
                return best >= 55 && best - second >= 19 ? (int?)index : null;
            } finally { screen.UnlockBits(data); }
        }
    }

    private static int Contrast(byte[] pixels, int stride, int width, int height, int top, int bottom) {
        top = Math.Max(0, top + 4);
        bottom = Math.Min(height, bottom - 4);
        if (bottom - top < 18) return 0;
        var histogram = new int[256];
        for (int y = top; y < bottom; y += 2) {
            int line = y * stride;
            int background = Luma(pixels, line + 16);
            for (int x = 15; x < width - 22; x += 2) {
                int difference = Math.Abs(Luma(pixels, line + 4 * x) - background);
                histogram[difference]++;
            }
        }
        int samples = 0;
        for (int i = 255; i > 0; i--) {
            samples += histogram[i];
            if (samples >= 16) return i;
        }
        return 0;
    }
}
'@
[void][AppleMusicLyrics]::SetProcessDPIAware()

while ($null -ne ($line = [Console]::ReadLine())) {
    try {
        $request = ConvertFrom-Json -InputObject $line
        $process = Get-Process -Name AppleMusic -ErrorAction SilentlyContinue | Where-Object MainWindowHandle | Select-Object -First 1
        $result = if ($process -and $request.title) {
            $lyrics = [AppleMusicLyrics]::Read($process.MainWindowHandle, $request.title, [bool] $request.open)
            @{ lines = $lyrics.Lines; first = $lyrics.First; active = $lyrics.Active; anchor = $lyrics.Anchor;
                loading = $lyrics.Loading; closed = $lyrics.Closed }
        } else { @{ lines = @() } }
        [Console]::WriteLine((ConvertTo-Json -Compress $result))
    } catch {
        [Console]::Error.WriteLine($_.Exception.Message)
        [Console]::WriteLine('{"lines":[]}')
    }
}
