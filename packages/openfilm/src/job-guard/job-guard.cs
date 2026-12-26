// HHAIStudio Windows Job Object 守护器（仅用 .NET Framework 4.x 自带 csc.exe 编译，零第三方依赖）。
// 用法：hhai-job-guard.exe --owner <主进程PID> --pipe <命名管道名（不含 \\.\pipe\ 前缀）>
// 行为：
//  1. 创建一个开启 KILL_ON_JOB_CLOSE 的 Job，所有被 assign 进来的进程及其后代都在这个 Job 里。
//  2. 本进程句柄句柄只被本守护器持有：守护器退出 → 内核自动终止 Job 内所有进程，不残留显存。
//  3. 主线程阻塞等待「主进程句柄」信号（主进程退出或被杀都会触发）→ 守护器退出 → 全清。
//     因此「Studio 子进程单独崩溃 / 重启」不影响引擎，而「主进程退出」一定清干净。
//  4. 命名管道接收纯文本行："assign <pid>" → 回 "ok"，"noop" → 回 "ok"，异常回 "err <code>"。
//  5. 同 pipe 名已有一个守护器在跑时，新起的实例立即退出（单实例）。

using System;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class JobGuard
{
    private const int JobObjectExtendedLimitInformation = 9;
    private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
    private const uint SYNCHRONIZE = 0x00100000;
    private const uint PROCESS_SET_QUOTA = 0x0100;
    private const uint PROCESS_TERMINATE = 0x0001;
    private const uint INFINITE = 0xFFFFFFFF;

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public IntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr hJob, int JobObjectInfoClass, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, int dwProcessId);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    private static int AssignPid(IntPtr job, int pid)
    {
        IntPtr hProc = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid);
        if (hProc == IntPtr.Zero) return Marshal.GetLastWin32Error();
        try
        {
            if (!AssignProcessToJobObject(job, hProc)) return Marshal.GetLastWin32Error();
            return 0;
        }
        finally
        {
            CloseHandle(hProc);
        }
    }

    private static void PipeLoop(IntPtr job, string pipeName)
    {
        while (true)
        {
            NamedPipeServerStream server = null;
            try
            {
                server = new NamedPipeServerStream(pipeName, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.None);
                server.WaitForConnection();
                using (server)
                using (StreamReader sr = new StreamReader(server, Encoding.UTF8, false, 1024, true))
                using (StreamWriter sw = new StreamWriter(server, new UTF8Encoding(false), 1024, true))
                {
                    sw.AutoFlush = true;
                    string line;
                    while ((line = sr.ReadLine()) != null)
                    {
                        line = line.Trim();
                        if (line == "noop")
                        {
                            sw.WriteLine("ok");
                        }
                        else if (line.StartsWith("assign ", StringComparison.Ordinal))
                        {
                            int pid;
                            if (!int.TryParse(line.Substring(7).Trim(), out pid) || pid <= 0)
                            {
                                sw.WriteLine("err bad-pid");
                                continue;
                            }
                            int err = AssignPid(job, pid);
                            sw.WriteLine(err == 0 ? "ok" : ("err " + err.ToString()));
                        }
                        else
                        {
                            sw.WriteLine("err unknown-cmd");
                        }
                    }
                }
            }
            catch
            {
                if (server != null) try { server.Dispose(); } catch { }
            }
        }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        int ownerPid = 0;
        string pipeName = "";
        for (int i = 0; i < args.Length - 1; i++)
        {
            if (args[i] == "--owner") int.TryParse(args[i + 1], out ownerPid);
            if (args[i] == "--pipe") pipeName = args[i + 1];
        }
        if (ownerPid <= 0 || string.IsNullOrEmpty(pipeName)) return 2;

        bool createdNew;
        using (Mutex mutex = new Mutex(true, "Local\\" + pipeName + "-mutex", out createdNew))
        {
            if (!createdNew) return 0;

            IntPtr job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) return 3;

            JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            int size = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr ptr = Marshal.AllocHGlobal(size);
            try
            {
                Marshal.StructureToPtr(info, ptr, false);
                if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, ptr, (uint)size)) return 4;
            }
            finally
            {
                Marshal.FreeHGlobal(ptr);
            }

            IntPtr ownerHandle = OpenProcess(SYNCHRONIZE, false, ownerPid);
            if (ownerHandle == IntPtr.Zero)
            {
                /* 主进程已经不在了：不开空守护，直接关 Job（里面还没进程）退出 */
                CloseHandle(job);
                return 5;
            }

            Thread pipeThread = new Thread(delegate() { PipeLoop(job, pipeName); });
            pipeThread.IsBackground = true;
            pipeThread.Start();

            try
            {
                WaitForSingleObject(ownerHandle, INFINITE);
            }
            finally
            {
                CloseHandle(ownerHandle);
            }

            /* 走到这里说明主进程退出：释放 Job 句柄会触发 KILL_ON_JOB_CLOSE 清掉全部子进程 */
            CloseHandle(job);
            return 0;
        }
    }
}
