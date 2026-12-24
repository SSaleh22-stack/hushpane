// Hushpane in the "Share" window of Windows. Windows only lists programs there that carry a
// certificate it trusts, so this small program has one, in the package around it. It gives
// the paths of the shared files to Hushpane, the same way as "Send to" does. It opens,
// copies and sends nothing itself.
//
// scripts/build-share.js makes it, and share/setup.ps1 adds it to a PC.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using Windows.ApplicationModel;
using Windows.ApplicationModel.Activation;
using Windows.ApplicationModel.DataTransfer;
using Windows.ApplicationModel.DataTransfer.ShareTarget;
using Windows.Foundation;
using Windows.Storage;

static class Share
{
    // Where the installer puts it. This starter always opens the newest version.
    static readonly string Program = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "hushpane", "Hushpane.exe");

    static T Wait<T>(IAsyncOperation<T> operation)
    {
        while (operation.Status == AsyncStatus.Started) Thread.Sleep(20);
        return operation.GetResults();
    }

    // What is started here would count as a part of this package. So the desktop of Windows
    // is asked to start it, and then it is the same as a double click.
    static void Open(string program, IEnumerable<string> files)
    {
        string words = string.Join(" ", files.Select(file => "\"" + file + "\""));
        try
        {
            dynamic windows = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("9BA05972-F6A8-11CF-A442-00A0C90A8F39")));
            object desktopFolder = 0, nothing = Type.Missing;
            int window;
            dynamic desktop = windows.FindWindowSW(ref desktopFolder, ref nothing, 8, out window, 1);
            desktop.Document.Application.ShellExecute(program, words, Path.GetDirectoryName(program), "open", 1);
        }
        catch (Exception)
        {
            Process.Start(new ProcessStartInfo(program, words) { UseShellExecute = false });
        }
    }

#if TRY
    // For the test: the program to open, then the files.
    static int Main(string[] args) { Open(args[0], args.Skip(1)); return 0; }
#else
    static int Main()
    {
        ShareOperation share = null;
        try
        {
            var started = AppInstance.GetActivatedEventArgs() as ShareTargetActivatedEventArgs;
            if (started == null) return 2; // not opened from the Share window
            share = started.ShareOperation;
            share.ReportStarted();
            if (!File.Exists(Program)) { share.ReportError("Hushpane is not installed on this PC."); return 1; }
            if (!share.Data.Contains(StandardDataFormats.StorageItems)) { share.ReportError("Hushpane can take files only."); return 1; }
            var items = Wait(share.Data.GetStorageItemsAsync());
            share.ReportDataRetrieved();
            // Some programs share a picture that is not a file on this PC yet.
            if (items.Count == 0 || items.Any(item => string.IsNullOrEmpty(item.Path))) { share.ReportError("Save it as a file first, then share that file."); return 1; }
            Open(Program, items.Select(item => item.Path));
            share.ReportCompleted();
            return 0;
        }
        catch (Exception error)
        {
            if (share != null) try { share.ReportError("Hushpane did not get the file. Use \"Send to\" instead. (0x" + error.HResult.ToString("X8") + ")"); } catch (Exception) { }
            return 1;
        }
    }
#endif
}
