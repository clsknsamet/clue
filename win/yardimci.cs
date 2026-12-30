// Windows'ta Node'un tek başına yapamadığı işler. win.mjs bu dosyayı Windows'la gelen PowerShell ile derleyip çalıştırır.
// PowerShell 5.1'in derleyicisi C# 5 bilir: daha yeni yazımlar kullanılmaz.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

public static class Clue
{
    [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);

    // ---------- sözde terminal (ConPTY): içinde açılan program gerçek bir konsolda olduğunu sanır ----------
    // Girdi parça parça gelir: 1 bayt tür, 4 bayt boy, içerik. Tür 0 yazılan metin, 1 yeni boy, 2 başlangıç (boy ve komut satırı).
    // Çıktı olduğu gibi verilir. Girdi kapanırsa terminal de içindekilerle birlikte kapanır.
    [StructLayout(LayoutKind.Sequential)]
    public struct BASLANGIC
    {
        public int boy; public IntPtr a, masa, baslik; public int x, y, en, yuk, enK, yukK, renk, bayrak; public short goster, b; public IntPtr c, girdi, cikti, hata, ozellik;
    }
    [StructLayout(LayoutKind.Sequential)] public struct ACILAN { public IntPtr islem, kol; public int pid, tid; }
    [DllImport("kernel32", SetLastError = true)] static extern bool CreatePipe(out SafeFileHandle oku, out SafeFileHandle yaz, IntPtr g, int boy);
    [DllImport("kernel32")] static extern int CreatePseudoConsole(int boyut, SafeFileHandle girdi, SafeFileHandle cikti, int bayrak, out IntPtr k);
    [DllImport("kernel32")] static extern int ResizePseudoConsole(IntPtr k, int boyut);
    [DllImport("kernel32")] static extern void ClosePseudoConsole(IntPtr k);
    [DllImport("kernel32", SetLastError = true)] static extern bool InitializeProcThreadAttributeList(IntPtr l, int adet, int bayrak, ref IntPtr boy);
    [DllImport("kernel32", SetLastError = true)] static extern bool UpdateProcThreadAttribute(IntPtr l, int bayrak, IntPtr ne, IntPtr deger, IntPtr boy, IntPtr x, IntPtr y);
    [DllImport("kernel32")] static extern void DeleteProcThreadAttributeList(IntPtr l);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcessW(string ad, StringBuilder komut, IntPtr a, IntPtr b, bool miras, int bayrak, IntPtr ortam, string klasor, ref BASLANGIC s, out ACILAN p);
    [DllImport("kernel32")] static extern int WaitForSingleObject(IntPtr h, int ms);
    [DllImport("kernel32")] static extern bool GetExitCodeProcess(IntPtr h, out int kod);

    static byte[] Tam(Stream s, int boy)
    {
        var b = new byte[boy]; for (int i = 0, n; i < boy; i += n) if ((n = s.Read(b, i, boy - i)) <= 0) return null;
        return b;
    }
    static int Boyut(byte[] b) { return BitConverter.ToInt32(b, 0); }   // COORD: önce sütun, sonra satır, ikişer bayt
    static void Dene(bool oldu) { if (!oldu) throw new Win32Exception(Marshal.GetLastWin32Error()); }

    public static int Terminal()
    {
        try { return Ac(Console.OpenStandardInput(), Console.OpenStandardOutput()); }
        catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
    }
    static int Ac(Stream girdi, Stream cikti)
    {
        var bas = Tam(girdi, 5); var ilk = bas == null || bas[0] != 2 ? null : Tam(girdi, BitConverter.ToInt32(bas, 1)); if (ilk == null) return 1;
        SafeFileHandle gOku, gYaz, cOku, cYaz; Dene(CreatePipe(out gOku, out gYaz, IntPtr.Zero, 0)); Dene(CreatePipe(out cOku, out cYaz, IntPtr.Zero, 0));
        IntPtr konsol; Marshal.ThrowExceptionForHR(CreatePseudoConsole(Boyut(ilk), gOku, cYaz, 0, out konsol));
        var boy = IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref boy);
        // Kendi girdi ve çıktımız borudur. Boş tutamaç verilmezse program konsola değil ona yazar.
        var s = new BASLANGIC(); s.boy = Marshal.SizeOf(typeof(BASLANGIC)); s.bayrak = 0x100; s.ozellik = Marshal.AllocHGlobal(boy);
        bool init = false;
        ACILAN p;
        try
        {
            Dene(InitializeProcThreadAttributeList(s.ozellik, 1, 0, ref boy));
            init = true;
            Dene(UpdateProcThreadAttribute(s.ozellik, 0, new IntPtr(0x20016), konsol, new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero));
            Dene(CreateProcessW(null, new StringBuilder(Encoding.UTF8.GetString(ilk, 4, ilk.Length - 4)), IntPtr.Zero, IntPtr.Zero, false, 0x80000, IntPtr.Zero, null, ref s, out p));
        }
        finally
        {
            if (init) DeleteProcThreadAttributeList(s.ozellik);
            Marshal.FreeHGlobal(s.ozellik);
        }
        CloseHandle(p.kol); gOku.Dispose(); cYaz.Dispose();

        var kilit = new object(); var acik = true;
        Action kapat = () => { lock (kilit) { if (!acik) return; acik = false; } ClosePseudoConsole(konsol); };
        var okuyan = new Thread(() =>
        {
            var b = new byte[65536];
            try { using (var f = new FileStream(cOku, FileAccess.Read, 1)) for (int n; (n = f.Read(b, 0, b.Length)) > 0;) { cikti.Write(b, 0, n); cikti.Flush(); } } catch (IOException) { }
        });
        var yazan = new Thread(() =>
        {
            try
            {
                using (var f = new FileStream(gYaz, FileAccess.Write, 1))
                    for (byte[] t, v; (t = Tam(girdi, 5)) != null && (v = Tam(girdi, BitConverter.ToInt32(t, 1))) != null;)
                        if (t[0] == 0) { f.Write(v, 0, v.Length); f.Flush(); } else lock (kilit) { if (acik) ResizePseudoConsole(konsol, Boyut(v)); }
            }
            catch (IOException) { }
            kapat();
        });
        yazan.IsBackground = true; okuyan.Start(); yazan.Start();
        WaitForSingleObject(p.islem, -1); int kod; GetExitCodeProcess(p.islem, out kod);
        kapat(); okuyan.Join();   // kalan çıktı bitene kadar
        return kod;
    }

    // ---------- işlem listesi: gelen her satıra karşılık açık ajanlar, sonunda tek noktalı satır ----------
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct ISLEM
    {
        public int boy, kullanim, pid; public IntPtr yigin; public int modul, is_, ust, oncelik, bayrak;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string ad;
    }
    [DllImport("kernel32")] static extern IntPtr CreateToolhelp32Snapshot(int ne, int pid);
    [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr h, ref ISLEM p);
    [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr h, ref ISLEM p);
    [DllImport("kernel32")] static extern IntPtr OpenProcess(int hak, bool miras, int pid);
    [DllImport("kernel32")] static extern bool GetProcessTimes(IntPtr h, out long basla, out long bitis, out long cekirdek, out long kullanici);
    [DllImport("kernel32")] static extern bool ReadProcessMemory(IntPtr h, IntPtr yer, byte[] b, IntPtr boy, IntPtr okunan);
    [DllImport("ntdll")] static extern int NtQueryInformationProcess(IntPtr h, int ne, IntPtr b, int boy, out int gereken);
    [DllImport("shell32", CharSet = CharSet.Unicode)] static extern IntPtr CommandLineToArgvW(string s, out int adet);
    [DllImport("kernel32")] static extern IntPtr LocalFree(IntPtr p);

    static readonly HashSet<string> ADLAR = new HashSet<string>(new[] { "node.exe", "bun.exe", "codex.exe", "agy.exe", "gemini.exe", "claude.exe" }, StringComparer.OrdinalIgnoreCase);

    static byte[] Oku(IntPtr h, long yer, int boy)
    {
        var b = new byte[boy];
        return ReadProcessMemory(h, new IntPtr(yer), b, new IntPtr(boy), IntPtr.Zero) ? b : null;
    }
    static string[] Komut(IntPtr h)
    {
        int n; NtQueryInformationProcess(h, 60, IntPtr.Zero, 0, out n); if (n <= 0) return null;   // ProcessCommandLineInformation
        var b = Marshal.AllocHGlobal(n);
        try
        {
            if (NtQueryInformationProcess(h, 60, b, n, out n) != 0) return null;
            var s = Marshal.PtrToStringUni(Marshal.ReadIntPtr(b, IntPtr.Size), Marshal.ReadInt16(b) / 2); if (s.Length == 0) return null;
            int adet; var l = CommandLineToArgvW(s, out adet); if (l == IntPtr.Zero) return null;
            var o = new string[adet]; for (int i = 0; i < adet; i++) o[i] = Marshal.PtrToStringUni(Marshal.ReadIntPtr(l, i * IntPtr.Size));
            LocalFree(l); return o;
        }
        finally { Marshal.FreeHGlobal(b); }
    }
    // Başka bir işlemin klasörünü veren bir Windows çağrısı yok: işlemin kendi başlangıç bilgisinden okunur (64 bit yerleşimi)
    static string Klasor(IntPtr h)
    {
        if (IntPtr.Size != 8) return null;
        int n; var b = Marshal.AllocHGlobal(48);
        try
        {
            if (NtQueryInformationProcess(h, 0, b, 48, out n) != 0) return null;
            var p = Oku(h, Marshal.ReadInt64(b, 8) + 0x20, 8); if (p == null) return null;
            var k = Oku(h, BitConverter.ToInt64(p, 0) + 0x38, 16); if (k == null) return null;
            var m = Oku(h, BitConverter.ToInt64(k, 8), BitConverter.ToUInt16(k, 0));
            return m == null ? null : Encoding.Unicode.GetString(m);
        }
        finally { Marshal.FreeHGlobal(b); }
    }
    static string Kodla(string s) { return Convert.ToBase64String(Encoding.UTF8.GetBytes(s)); }

    public static void Islemler()
    {
        while (Console.In.ReadLine() != null)
        {
            var cikti = new StringBuilder(); var liste = CreateToolhelp32Snapshot(2, 0); var p = new ISLEM(); p.boy = Marshal.SizeOf(typeof(ISLEM));
            var hepsi = new Dictionary<int, ISLEM>(); for (var var_ = Process32FirstW(liste, ref p); var_; var_ = Process32NextW(liste, ref p)) hepsi[p.pid] = p;
            // Yalnız adı listede olanlar ve onları başlatanlar yazılır: numara, üst işlem, başlama anı (ms). Klasör ve komut yalnız listedekilerden okunur.
            var gerek = new HashSet<int>(); foreach (var x in hepsi.Values) if (ADLAR.Contains(x.ad)) for (var q = x; gerek.Add(q.pid) && hepsi.TryGetValue(q.ust, out q); ) { }
            foreach (var pid in gerek)
            {
                p = hepsi[pid]; var bizde = ADLAR.Contains(p.ad); var h = OpenProcess(bizde ? 0x1010 : 0x1000, false, pid);   // yalnız bilgi sorma, listedekilerde bir de okuma hakkı
                long basla = 0, _; if (h != IntPtr.Zero && !GetProcessTimes(h, out basla, out _, out _, out _)) basla = 0;
                cikti.Append(pid).Append('\t').Append(p.ust).Append('\t').Append(basla / 10000);
                if (h != IntPtr.Zero) try
                {
                    var k = bizde ? Komut(h) : null; var yer = k == null ? null : Klasor(h);
                    if (yer != null) cikti.Append('\t').Append(Kodla(yer)).Append('\t').Append(Kodla(string.Join("\0", k)));
                }
                finally { CloseHandle(h); }
                cikti.Append('\n');
            }
            CloseHandle(liste); Console.Out.Write(cikti.Append(".\n").ToString()); Console.Out.Flush();
        }
    }
}
