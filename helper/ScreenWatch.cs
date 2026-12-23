// Prints how many screens Windows is drawing to, and whether the PC's own
// built-in panel is one of them. A new line is printed only when that changes.
//
//   "2 1"  two active screens, one of them is the built-in panel
//   "err"  Windows would not say (the app then keeps the blur on)
//
// This exists because a mirrored (duplicated) projector looks like a single
// screen to normal app APIs. It reads display settings only and changes nothing.

using System;
using System.Runtime.InteropServices;
using System.Threading;

static class ScreenWatch
{
    const uint QDC_ONLY_ACTIVE_PATHS = 2;
    const int PathSize = 72;             // sizeof(DISPLAYCONFIG_PATH_INFO)
    const int ModeSize = 64;             // sizeof(DISPLAYCONFIG_MODE_INFO)
    const int OutputTechnologyOffset = 36;

    [DllImport("user32.dll")]
    static extern int GetDisplayConfigBufferSizes(uint flags, out uint paths, out uint modes);

    [DllImport("user32.dll")]
    static extern int QueryDisplayConfig(uint flags, ref uint paths, IntPtr pathArray,
        ref uint modes, IntPtr modeArray, IntPtr topology);

    static bool IsBuiltIn(uint technology)
    {
        return technology == 0x80000000  // internal
            || technology == 6           // LVDS
            || technology == 11          // embedded DisplayPort
            || technology == 13;         // embedded UDI
    }

    static string Read()
    {
        // The layout can change between the two calls, so allow a few retries.
        for (int attempt = 0; attempt < 5; attempt++)
        {
            uint paths, modes;
            if (GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, out paths, out modes) != 0) return "err";

            IntPtr pathArray = Marshal.AllocHGlobal((int)(paths + 1) * PathSize);
            IntPtr modeArray = Marshal.AllocHGlobal((int)(modes + 1) * ModeSize);
            try
            {
                int result = QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, ref paths, pathArray,
                    ref modes, modeArray, IntPtr.Zero);
                if (result == 122) continue; // ERROR_INSUFFICIENT_BUFFER
                if (result != 0) return "err";

                bool builtIn = false;
                for (int i = 0; i < paths; i++)
                {
                    uint technology = (uint)Marshal.ReadInt32(pathArray, i * PathSize + OutputTechnologyOffset);
                    if (IsBuiltIn(technology)) builtIn = true;
                }
                return paths + " " + (builtIn ? "1" : "0");
            }
            finally
            {
                Marshal.FreeHGlobal(pathArray);
                Marshal.FreeHGlobal(modeArray);
            }
        }
        return "err";
    }

    static void Main()
    {
        // Exit as soon as the app that started us goes away.
        Thread parent = new Thread(delegate ()
        {
            while (Console.In.Read() != -1) { }
            Environment.Exit(0);
        });
        parent.IsBackground = true;
        parent.Start();

        string last = null;
        while (true)
        {
            string now = Read();
            if (now != last)
            {
                Console.Out.WriteLine(now);
                Console.Out.Flush();
                last = now;
            }
            Thread.Sleep(1000);
        }
    }
}
