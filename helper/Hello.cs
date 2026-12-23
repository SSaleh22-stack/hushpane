// Asks Windows Hello (fingerprint, face or PIN) whether the person at the PC is
// the owner of this Windows account. Windows shows the question and does the
// checking; this helper only sees the answer, never a fingerprint, face or PIN.
//
//   Hello.exe check          prints "Available" when Windows Hello is set up
//   Hello.exe ask <window>   prints "Verified" when the person was recognised

using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Threading;
using Windows.Foundation;
using Windows.Security.Credentials.UI;

static class Hello
{
    // Lets a normal desktop window own the Windows Hello question.
    [ComImport, Guid("39E050C3-4E74-441A-8DC0-B81104DF949C"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
    interface IUserConsentVerifierInterop
    {
        IAsyncOperation<UserConsentVerificationResult> RequestVerificationForWindowAsync(
            IntPtr window, [MarshalAs(UnmanagedType.HString)] string message, [In] ref Guid operation);
    }

    static string Wait<T>(IAsyncOperation<T> operation)
    {
        while (operation.Status == AsyncStatus.Started) Thread.Sleep(30);
        if (operation.Status != AsyncStatus.Completed) return operation.Status.ToString();
        return operation.GetResults().ToString();
    }

    static string Ask(IntPtr window)
    {
        var verifier = (IUserConsentVerifierInterop)WindowsRuntimeMarshal.GetActivationFactory(typeof(UserConsentVerifier));
        Guid operation = typeof(IAsyncOperation<UserConsentVerificationResult>).GUID;
        return Wait(verifier.RequestVerificationForWindowAsync(window, "Unlock WhatsApp", ref operation));
    }

    static int Main(string[] args)
    {
        try
        {
            string answer;
            if (args.Length == 1 && args[0] == "check") answer = Wait(UserConsentVerifier.CheckAvailabilityAsync());
            else if (args.Length == 2 && args[0] == "ask") answer = Ask(new IntPtr(long.Parse(args[1])));
            else return 2;
            Console.Out.WriteLine(answer);
            return 0;
        }
        catch (Exception error)
        {
            Console.Out.WriteLine("Error " + error.GetType().Name + " 0x" + error.HResult.ToString("X8"));
            return 1;
        }
    }
}
