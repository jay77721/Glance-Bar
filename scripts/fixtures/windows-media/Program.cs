using System.Diagnostics;
using System.Text.Json;
using System.Windows.Automation;
using Windows.Media.Control;

// Read-only Windows session enumeration. Only the two public fixture labels leave the probe.
internal static class Program
{
    private const string FirstTitle = "Glance test track A", FirstArtist = "Test artist A";
    private const string SecondTitle = "Glance test track B", SecondArtist = "Test artist B";

    private sealed record SessionView(int Count, string Current, string Playback, bool First, bool Second,
        bool DistinctSourceIds, bool CanPlay, bool CanPause, bool CanPrevious, bool CanNext);

    private static async Task<SessionView> ReadSessions(GlobalSystemMediaTransportControlsSessionManager manager)
    {
        var sessions = manager.GetSessions();
        var current = manager.GetCurrentSession();
        string? firstSource = null, secondSource = null;
        foreach (var session in sessions)
        {
            var media = await session.TryGetMediaPropertiesAsync().AsTask().WaitAsync(TimeSpan.FromSeconds(5));
            if (media.Title == FirstTitle && media.Artist == FirstArtist) firstSource = session.SourceAppUserModelId;
            if (media.Title == SecondTitle && media.Artist == SecondArtist) secondSource = session.SourceAppUserModelId;
        }
        // Two desktop browsers can share the same app identity on this runner.
        // Read the selected session itself and match the two independent fixture tracks.
        string selected = "none";
        if (current != null)
        {
            var media = await current.TryGetMediaPropertiesAsync().AsTask().WaitAsync(TimeSpan.FromSeconds(5));
            selected = media.Title == FirstTitle && media.Artist == FirstArtist ? "first" :
                media.Title == SecondTitle && media.Artist == SecondArtist ? "second" : "other";
        }
        var playback = current?.GetPlaybackInfo();
        var controls = playback?.Controls;
        return new(sessions.Count, selected, playback?.PlaybackStatus.ToString() ?? "none",
            firstSource != null, secondSource != null, firstSource != null && secondSource != null && firstSource != secondSource,
            controls?.IsPlayEnabled == true, controls?.IsPauseEnabled == true,
            controls?.IsPreviousEnabled == true, controls?.IsNextEnabled == true);
    }

    private sealed record Card(bool Resident, bool FirstTitle, bool FirstArtist, bool SecondTitle, bool SecondArtist,
        bool PausedLabel, bool Play, bool Pause, bool Previous, bool Next);
    private sealed record ProductView(Card Card, AutomationElement? Play, AutomationElement? Pause);

    private static ProductView ReadProduct(Process product)
    {
        product.Refresh();
        if (product.HasExited) throw new InvalidOperationException("Installed app exited.");
        var root = AutomationElement.FromHandle(product.MainWindowHandle);
        if (root.Current.ProcessId != product.Id) throw new InvalidOperationException("Unexpected window owner.");
        var nodes = root.FindAll(TreeScope.Descendants, Condition.TrueCondition).Cast<AutomationElement>().ToArray();
        var names = string.Join("\n", nodes.Select(n => n.Current.Name));
        AutomationElement? Button(string en, string zh) => nodes.FirstOrDefault(n =>
            n.Current.ControlType == ControlType.Button && n.Current.IsEnabled && (n.Current.Name == en || n.Current.Name == zh));
        var play = Button("Play", "播放");
        var pause = Button("Pause", "暂停");
        var card = new Card(names.Contains("CPU") && (names.Contains("Memory") || names.Contains("内存")),
            names.Contains(FirstTitle), names.Contains(FirstArtist), names.Contains(SecondTitle), names.Contains(SecondArtist),
            nodes.Any(n => n.Current.Name == "Paused"), play != null, pause != null, Button("Previous", "上一首") != null, Button("Next", "下一首") != null);
        return new(card, play, pause);
    }

    public static async Task<int> Main(string[] args)
    {
        using var product = Process.GetProcessById(int.Parse(args[0]));
        var stage = args[1];
        var manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync().AsTask().WaitAsync(TimeSpan.FromSeconds(8));
        var watch = Stopwatch.StartNew();
        var emptySince = Stopwatch.StartNew();
        string last = "";
        while (watch.Elapsed < TimeSpan.FromSeconds(42))
        {
            var os = await ReadSessions(manager);
            ProductView productView;
            try { productView = ReadProduct(product); }
            catch (ElementNotAvailableException) { await Task.Delay(200); continue; }
            var card = productView.Card;
            var line = JsonSerializer.Serialize(new { stage, os, card });
            if (line != last) { Console.WriteLine(line); last = line; }
            if (stage is "baseline" or "empty")
            {
                if (os.Count != 0 || os.Current != "none" || !card.Resident || card.FirstTitle || card.FirstArtist
                    || card.SecondTitle || card.SecondArtist || card.Play || card.Pause)
                    emptySince.Restart();
                else if (stage == "baseline" || emptySince.Elapsed >= TimeSpan.FromSeconds(25))
                    return 0;
            }
            else
            {
                bool second = stage == "second";
                bool paused = stage == "resume";
                bool matches = os.Current == (second ? "second" : "first") && os.Playback == (paused ? "Paused" : "Playing")
                    && (second ? os.Count == 2 && os.First && os.Second && card.SecondTitle && card.SecondArtist && !card.FirstTitle :
                        os.Count == 1 && os.First && card.FirstArtist && !card.SecondTitle &&
                        (paused ? card.PausedLabel && card.Play : card.FirstTitle)) && !card.Resident;
                if (matches)
                {
                    if (stage is not ("pause" or "resume")) return 0;
                    if (paused ? !os.CanPlay : !os.CanPause) return 4;
                    var button = paused ? productView.Play : productView.Pause;
                    if (button != null)
                    {
                        // An aria-pressed WebView2 button exposes Toggle rather than Invoke.
                        if (button.TryGetCurrentPattern(TogglePattern.Pattern, out var toggle))
                            ((TogglePattern)toggle).Toggle();
                        else if (button.TryGetCurrentPattern(InvokePattern.Pattern, out var invoke))
                            ((InvokePattern)invoke).Invoke();
                        else
                            throw new InvalidOperationException("Unsupported media button patterns: " +
                                string.Join(", ", button.GetSupportedPatterns().Select(p => p.ProgrammaticName)));
                        Console.WriteLine("Invoked the installed media button for " + stage + ".");
                        return 0;
                    }
                }
            }
            await Task.Delay(300);
        }
        throw new TimeoutException("Could not verify installed media stage " + stage);
    }
}
