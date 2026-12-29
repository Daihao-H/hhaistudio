/*
 * baeHost — 把另一个程序的窗口挂进我们窗口里的那一小块（BAE 的动效页用）。
 *
 * 为什么要有它：Electron 没有改宿主窗口父子的 API，node 里也没有 ffi。这个程序只做一件事：
 * 用 Win32 的 SetParent 把 BAE 的主窗口变成宿主窗口（HHAIStudio 的主窗口）的子窗口，并按给定的
 * 客户区矩形摆好。这样 BAE 的 D3D12 画面就画在我们那一页的位置上，鼠标键盘也直接归它。
 *
 * 协议：一行一条命令，一条命令回一行（UTF-8）。由 Node 主进程 spawn 起来常驻，stdin 关了它就退，
 * 退出前会把自己挂上去的窗口还回去（父窗口设回桌面、样式还原），不会留一个没爹的 BAE。
 *
 *   attach <pid|0xhwnd> <hostHwnd> <x> <y> <w> <h> [timeoutMs]   -> ok hwnd=0x...
 *   move <x> <y> <w> <h>                                          -> ok（摆位置，并保持它压在 Chromium 上面）
 *   activate <x> <y> <w> <h>                                      -> ok（一次做完：摆位置 + 提到顶 + 显示 + 焦点给它）
 *   deactivate                                                    -> ok（焦点还给 Chromium 渲染窗口 + 藏起来）
 *   show / hide                                                   -> ok
 *   top                                                           -> ok（只提到 Chromium 上面，不动位置）
 *   focus                                                         -> ok（键盘焦点交给它）
 *   detach                                                        -> ok
 *   close                                                         -> ok（给 BAE 发 WM_CLOSE，让它自己收尾）
 *   pid                                                           -> ok pid=...
 *   rect                                                          -> ok x y w h（当前客户区）
 *   ping                                                          -> ok
 *   quit                                                          -> ok（先 detach 再退出）
 *
 * 实测记下的三件事（1.1.44）：
 *   · BAE 挂成子窗口后，Chromium 的渲染子窗口会在运行中跑到它上面（窗口重建/最大化），
 *     `WindowFromPoint` 全落在 Chromium 上 —— 所以每次 move/activate 都要把它重新提到顶；
 *   · 鼠标到了 BAE，键盘焦点仍停在主窗口：跨进程 SetFocus 必须先 AttachThreadInput
 *     （本线程 + 前台窗口线程 + 目标窗口线程），再 SetForegroundWindow/SetActiveWindow/SetFocus；
 *   · 焦点还给 Chromium 要找宿主窗口的子窗口 Chrome_RenderWidgetHostHWND（最大的那个）。
 *
 * 编译：node scripts/build-bae-host.mjs（csc，.NET Framework 4 自带，单文件、无第三方依赖）。
 */
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class BaeHost
{
    const int GWL_STYLE = -16;
    const int GWL_EXSTYLE = -20;

    const int WS_CHILD = 0x40000000;
    const int WS_POPUP = unchecked((int)0x80000000);
    const int WS_CAPTION = 0x00C00000;
    const int WS_THICKFRAME = 0x00040000;
    const int WS_MINIMIZEBOX = 0x00020000;
    const int WS_MAXIMIZEBOX = 0x00010000;
    const int WS_SYSMENU = 0x00080000;
    const int WS_CLIPCHILDREN = 0x02000000;
    const int WS_CLIPSIBLINGS = 0x04000000;

    const int WS_EX_APPWINDOW = 0x00040000;
    const int WS_EX_TOOLWINDOW = 0x00000080;

    const uint SWP_NOSIZE = 0x0001;
    const uint SWP_NOMOVE = 0x0002;
    const uint SWP_NOZORDER = 0x0004;
    const uint SWP_NOACTIVATE = 0x0010;
    const uint SWP_FRAMECHANGED = 0x0020;
    const uint SWP_SHOWWINDOW = 0x0040;

    const int SW_HIDE = 0;
    const int SW_SHOW = 5;
    const int SW_SHOWNA = 8;

    const uint GW_OWNER = 4;
    const uint WM_CLOSE = 0x0010;

    delegate bool EnumProc(IntPtr hwnd, IntPtr param);

    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr param);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr param);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr SetParent(IntPtr child, IntPtr parent);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr child);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr hwnd, int index, int value);
    [DllImport("user32.dll")] static extern bool MoveWindow(IntPtr hwnd, int x, int y, int w, int h, bool repaint);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int cmd);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] static extern IntPtr SetFocus(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetFocus();
    [DllImport("user32.dll")] static extern IntPtr SetActiveWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetActiveWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", SetLastError = true)] static extern bool AttachThreadInput(uint from, uint to, bool attach);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint tid, ref GTI info);
    [DllImport("user32.dll")] static extern bool PeekMessage(out MSG msg, IntPtr hwnd, uint min, uint max, uint remove);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowEx(int exStyle, string cls, string name, int style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
    [DllImport("user32.dll")] static extern uint GetQueueStatus(uint flags);
    [DllImport("kernel32.dll")] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);

    static IntPtr msgWnd = IntPtr.Zero;

    [StructLayout(LayoutKind.Sequential)]
    struct MSG
    {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam, lParam;
        public uint time;
        public int ptX, ptY, privateUse;
    }

    /**
     * 保证本线程有输入队列（消息队列）。
     * 实测（1.1.45）：baeHost 的 stdin/stdout 都是管子、主线程一直阻塞在 ReadLine，线程从来没有消息队列，
     * AttachThreadInput 直接返回 FALSE → SetFocus 被吞、键盘永远留在网页那边（日志 attach=0/0 focus=0x0）。
     * 调一次 PeekMessage 把队列建起来，attach/setfocus 才生效。
     */
    static void EnsureQueue()
    {
        MSG msg;
        /* 范围必须是 WM_USER 这种非零区间：PeekMessage(0,0) 不会把队列建起来（实测 attach 仍报 87 无效参数） */
        PeekMessage(out msg, IntPtr.Zero, 0x0400, 0x0400, 0);
    }

    /**
     * 建一个 message-only 窗口（父 = HWND_MESSAGE）。
     * 本线程一直阻塞在 ReadLine，没有窗口也没有消息循环；这种线程调 AttachThreadInput 会被 sys 判成
     * 「非 GUI 线程」→ 87 无效参数。有个窗口之后线程就是正经 GUI 线程，输入队列也随窗口建好。
     */
    static void EnsureMsgWindow()
    {
        if (msgWnd != IntPtr.Zero) return;
        msgWnd = CreateWindowEx(0, "STATIC", "bae-host", 0, 0, 0, 0, 0, new IntPtr(-3), IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
        EnsureQueue();
    }

    [StructLayout(LayoutKind.Sequential)]
    struct GTI
    {
        public uint cbSize;
        public uint flags;
        public IntPtr hwndActive, hwndFocus, hwndCapture, hwndMenuOwner, hwndMoveSize, hwndCaret;
        public int rcCaretLeft, rcCaretTop, rcCaretRight, rcCaretBottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }

    static IntPtr target = IntPtr.Zero;
    static IntPtr host = IntPtr.Zero;
    static int savedStyle;
    static int savedExStyle;
    static RECT savedRect;
    static bool attached;

    static void Say(string line)
    {
        Console.Out.Write(line + "\n");
        Console.Out.Flush();
    }

    static string Title(IntPtr hwnd)
    {
        int n = GetWindowTextLength(hwnd);
        if (n <= 0) return string.Empty;
        var sb = new StringBuilder(n + 1);
        GetWindowText(hwnd, sb, sb.Capacity);
        return sb.ToString();
    }

    /**
     * 找一个进程的主窗口：顶层、有爹的不算（弹出框），面积最大的那个。
     *
     * 实测（1.1.42 装机）：BAE（winit）除了真窗口还会建一个可见的辅助窗口
     * 'Winit Thread Event Target'，而真窗口 'Window Class / BAE - 未命名项目' 在刚起来时是**隐藏**的。
     * 只认「可见」会挑中那个空壳辅助窗口，把它挂进页面后就是一片黑 —— 所以这里：
     *   · 跳过 winit 的辅助窗口与 IME 窗口；
     *   · **不要求可见**（真窗口常常是隐藏着等我们 show），但必须有面积、有标题。
     * 面积最大的仍然是真窗口；辅助窗口没有标题，即使可见也进不来。
     */
    static IntPtr FindForPid(uint pid)
    {
        IntPtr best = IntPtr.Zero;
        long bestArea = 0;
        EnumWindows((hwnd, param) =>
        {
            uint owner;
            GetWindowThreadProcessId(hwnd, out owner);
            if (owner != pid) return true;
            if (GetWindow(hwnd, GW_OWNER) != IntPtr.Zero) return true;
            string cls = ClassOf(hwnd);
            if (cls == "Winit Thread Event Target" || cls == "IME" || cls == "MSCTFIME UI") return true;
            if (GetWindowTextLength(hwnd) <= 0) return true;
            RECT r;
            if (!GetWindowRect(hwnd, out r)) return true;
            long area = (long)(r.Right - r.Left) * (r.Bottom - r.Top);
            if (area <= 0) return true;
            if (area > bestArea) { bestArea = area; best = hwnd; }
            return true;
        }, IntPtr.Zero);
        return best;
    }

    static string ClassOf(IntPtr hwnd)
    {
        var name = new StringBuilder(256);
        GetClassName(hwnd, name, name.Capacity);
        return name.ToString();
    }

    static IntPtr FindForPidWaiting(uint pid, int timeoutMs)
    {
        var deadline = Environment.TickCount + Math.Max(0, timeoutMs);
        while (true)
        {
            IntPtr found = FindForPid(pid);
            if (found != IntPtr.Zero) return found;
            if (Environment.TickCount >= deadline) return IntPtr.Zero;
            Thread.Sleep(150);
        }
    }

    static IntPtr Resolve(string who, int timeoutMs)
    {
        if (who.StartsWith("0x", StringComparison.OrdinalIgnoreCase))
            return new IntPtr(long.Parse(who.Substring(2), NumberStyles.HexNumber));
        uint pid;
        if (!uint.TryParse(who, out pid)) return IntPtr.Zero;
        return FindForPidWaiting(pid, timeoutMs);
    }

    /** 宿主窗口自己的网页：Chromium 的渲染子窗口（焦点最后还给它的那个，面积最大的）。 */
    static IntPtr ChromeOf(IntPtr parent)
    {
        if (parent == IntPtr.Zero || !IsWindow(parent)) return IntPtr.Zero;
        IntPtr best = IntPtr.Zero;
        long bestArea = 0;
        EnumChildWindows(parent, (hwnd, param) =>
        {
            if (ClassOf(hwnd) != "Chrome_RenderWidgetHostHWND") return true;
            RECT r;
            if (!GetWindowRect(hwnd, out r)) return true;
            long area = (long)(r.Right - r.Left) * (r.Bottom - r.Top);
            if (area > bestArea) { bestArea = area; best = hwnd; }
            return true;
        }, IntPtr.Zero);
        return best;
    }

    /**
     * 把键盘焦点交给某个窗口（跨进程）。
     *
     * 实测（1.1.44）：鼠标点进 WS_CHILD 的 BAE 之后，系统焦点仍停在主窗口上，敲什么都被 Chromium 收走；
     * 直接 SetFocus 返回 0。要先 AttachThreadInput 把「本线程 + 前台窗口线程 + 目标窗口线程」的输入队列
     * 接起来，再 SetForegroundWindow/SetActiveWindow，SetFocus 才生效（接完就把线程拆开）。
     */
    static string FocusWindow(IntPtr hwnd, IntPtr anchor)
    {
        if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return "skip";
        EnsureQueue();
        uint cur = GetCurrentThreadId();
        uint targetThread = 0;
        uint targetPid = 0;
        /* 注意：GetWindowThreadProcessId 的「返回值」才是线程 id，out 参数是进程 id。
         * 1.1.44/1.1.45 头两次写成 `out targetThread`，于是把进程 id 当线程 id 传进 AttachThreadInput，
         * 系统一律回 ERROR_INVALID_PARAMETER(87)，焦点永远交不出去（日志 attach=0/0 err=87）。 */
        targetThread = GetWindowThreadProcessId(hwnd, out targetPid);
        IntPtr fg = GetForegroundWindow();
        uint fgThread = 0;
        uint fgPid = 0;
        if (fg != IntPtr.Zero) fgThread = GetWindowThreadProcessId(fg, out fgPid);
        bool left = targetThread != 0 && targetThread != cur && AttachThreadInput(cur, targetThread, true);
        int errLeft = left ? 0 : Marshal.GetLastWin32Error();
        if (!left) { EnsureQueue(); left = targetThread != 0 && targetThread != cur && AttachThreadInput(cur, targetThread, true); errLeft = left ? 0 : Marshal.GetLastWin32Error(); }
        if (!left) { EnsureMsgWindow(); left = targetThread != 0 && targetThread != cur && AttachThreadInput(cur, targetThread, true); errLeft = left ? 0 : Marshal.GetLastWin32Error(); }
        bool right = fgThread != 0 && fgThread != cur && fgThread != targetThread && AttachThreadInput(cur, fgThread, true);
        int errRight = right ? 0 : Marshal.GetLastWin32Error();
        if (!right) { EnsureQueue(); right = fgThread != 0 && fgThread != cur && fgThread != targetThread && AttachThreadInput(cur, fgThread, true); errRight = right ? 0 : Marshal.GetLastWin32Error(); }
        if (!right) { EnsureMsgWindow(); right = fgThread != 0 && fgThread != cur && fgThread != targetThread && AttachThreadInput(cur, fgThread, true); errRight = right ? 0 : Marshal.GetLastWin32Error(); }
        string diag;
        try
        {
            if (anchor != IntPtr.Zero && IsWindow(anchor))
            {
                SetForegroundWindow(anchor);
                SetActiveWindow(anchor);
            }
            IntPtr before = GetFocus();
            SetFocus(hwnd);
            /* 一次没成再补一次：前台锁/队列刚建好的第一下常被吞 */
            if (FocusOfThread(targetThread) != hwnd) { SetActiveWindow(anchor); SetFocus(hwnd); }
            diag = string.Format("cur={0} tt={1} at={2} attach={3}/{4} err={5}/{6} fg={7} before=0x{8} set=0x{9} focus=0x{10}",
                cur, targetThread, fgThread, left ? 1 : 0, right ? 1 : 0, errLeft, errRight, GetForegroundWindow().ToInt64().ToString("x"),
                before.ToInt64().ToString("x"), hwnd.ToInt64().ToString("x"), GetFocus().ToInt64().ToString("x"));
        }
        finally
        {
            if (right) AttachThreadInput(cur, fgThread, false);
            if (left) AttachThreadInput(cur, targetThread, false);
        }
        /* 交接完再看一次：焦点真的到了目标才算成功（Win 前台锁可能把 SetFocus 吞掉） */
        diag += " after=0x" + FocusOfThread(targetThread).ToInt64().ToString("x");
        return diag;
    }

    /** 某个线程当前的键盘焦点（跨进程只能靠 GetGUIThreadInfo 读）。 */
    static IntPtr FocusOfThread(uint tid)
    {
        if (tid == 0) return IntPtr.Zero;
        GTI gti = new GTI();
        gti.cbSize = (uint)Marshal.SizeOf(typeof(GTI));
        if (!GetGUIThreadInfo(tid, ref gti)) return IntPtr.Zero;
        return gti.hwndFocus;
    }

    /** 只把它提到兄弟里的最上面（Chromium 会在运行中跑到它上面），不动位置、不激活。 */
    static void Raise()
    {
        if (target == IntPtr.Zero || !IsWindow(target)) return;
        SetWindowPos(target, new IntPtr(0), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }

    static void Restore()
    {
        if (!attached || target == IntPtr.Zero || !IsWindow(target)) return;
        SetParent(target, IntPtr.Zero);
        SetWindowLong(target, GWL_STYLE, savedStyle);
        SetWindowLong(target, GWL_EXSTYLE, savedExStyle);
        MoveWindow(target, savedRect.Left, savedRect.Top, savedRect.Right - savedRect.Left, savedRect.Bottom - savedRect.Top, true);
        SetWindowPos(target, IntPtr.Zero, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        ShowWindow(target, SW_SHOW);
        attached = false;
    }

    static bool DoAttach(string who, string hostText, int x, int y, int w, int h, int timeoutMs)
    {
        if (attached) Restore();
        IntPtr found = Resolve(who, timeoutMs);
        if (found == IntPtr.Zero) { Say("err no-window " + who); return false; }
        /* 宿主窗口：`0x…` 是十六进制，纯数字按十进制（进程 id 那种写法不在这里用，避免歧义） */
        host = hostText.StartsWith("0x", StringComparison.OrdinalIgnoreCase)
            ? new IntPtr(long.Parse(hostText.Substring(2), NumberStyles.HexNumber))
            : new IntPtr(long.Parse(hostText));
        if (!IsWindow(host)) { Say("err no-host " + hostText); return false; }
        target = found;
        savedStyle = GetWindowLong(target, GWL_STYLE);
        savedExStyle = GetWindowLong(target, GWL_EXSTYLE);
        GetWindowRect(target, out savedRect);
        /* 子窗口化：去掉弹出/标题栏/边框/最大化，留着能收鼠标键盘的那些位 */
        int style = (savedStyle & ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU)) | WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS;
        int ex = (savedExStyle & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW;
        SetWindowLong(target, GWL_STYLE, style);
        SetWindowLong(target, GWL_EXSTYLE, ex);
        SetParent(target, host);
        /* 真窗口起来时常常是隐藏的（实测），挂进来之后要显式 show，否则页面里只有一片黑 */
        ShowWindow(target, SW_SHOW);
        SetWindowPos(target, new IntPtr(0), x, y, w, h, SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
        MoveWindow(target, x, y, w, h, true);
        Raise();
        attached = true;
        Say("ok hwnd=0x" + target.ToInt64().ToString("x") + " title=" + Title(target));
        return true;
    }

    static bool Do(string line)
    {
        string[] parts = line.Trim().Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 0) return true;
        string cmd = parts[0].ToLowerInvariant();
        try
        {
            switch (cmd)
            {
                case "attach":
                    if (parts.Length < 7) { Say("err usage attach <pid|0xhwnd> <hostHwnd> x y w h [timeoutMs]"); return true; }
                    DoAttach(parts[1], parts[2], int.Parse(parts[3]), int.Parse(parts[4]), int.Parse(parts[5]), int.Parse(parts[6]),
                        parts.Length > 7 ? int.Parse(parts[7]) : 20000);
                    return true;
                case "move":
                    if (!attached || target == IntPtr.Zero || !IsWindow(target)) { Say("err not-attached"); return true; }
                    if (parts.Length < 5) { Say("err usage move x y w h"); return true; }
                    MoveWindow(target, int.Parse(parts[1]), int.Parse(parts[2]), int.Parse(parts[3]), int.Parse(parts[4]), true);
                    Raise();
                    Say("ok");
                    return true;
                case "activate":
                    if (!attached || target == IntPtr.Zero || !IsWindow(target)) { Say("err not-attached"); return true; }
                    if (parts.Length < 5) { Say("err usage activate x y w h"); return true; }
                    MoveWindow(target, int.Parse(parts[1]), int.Parse(parts[2]), int.Parse(parts[3]), int.Parse(parts[4]), true);
                    Raise();
                    /* SW_SHOWNA：显示但不激活窗口本身（焦点下面单独交给它） */
                    ShowWindow(target, SW_SHOWNA);
                    Raise();
                    Say("ok " + FocusWindow(target, host));
                    return true;
                case "deactivate":
                    if (target != IntPtr.Zero && IsWindow(target))
                    {
                        /* 先把焦点还给网页，再藏：藏起来的窗口握着键盘焦点，回主界面敲快捷键会失灵 */
                        IntPtr chrome = ChromeOf(host);
                        Say("ok " + FocusWindow(chrome != IntPtr.Zero ? chrome : host, host));
                        ShowWindow(target, SW_HIDE);
                        return true;
                    }
                    Say("ok");
                    return true;
                case "rect":
                    if (target == IntPtr.Zero || !IsWindow(target)) { Say("err not-attached"); return true; }
                    RECT r; GetClientRect(target, out r);
                    Say(string.Format("ok {0} {1} {2} {3}", r.Left, r.Top, r.Right, r.Bottom));
                    return true;
                case "top":
                    Raise();
                    Say("ok");
                    return true;
                case "show":
                    if (target == IntPtr.Zero || !IsWindow(target)) { Say("err not-attached"); return true; }
                    ShowWindow(target, SW_SHOWNA);
                    Raise();
                    Say("ok");
                    return true;
                case "hide":
                    if (target != IntPtr.Zero && IsWindow(target)) ShowWindow(target, SW_HIDE);
                    Say("ok");
                    return true;
                case "focus":
                    Say("ok " + FocusWindow(target, host));
                    return true;
                case "probe":
                    /* 诊断用：probe <目标窗口> <锚窗口> —— 只做一次焦点交接并回报 attach 结果 */
                    if (parts.Length < 3) { Say("err usage probe <hwnd> <anchor>"); return true; }
                    {
                        IntPtr t2 = new IntPtr(long.Parse(parts[1].StartsWith("0x") ? parts[1].Substring(2) : parts[1], System.Globalization.NumberStyles.HexNumber));
                        IntPtr a2 = new IntPtr(long.Parse(parts[2].StartsWith("0x") ? parts[2].Substring(2) : parts[2], System.Globalization.NumberStyles.HexNumber));
                        Say("ok " + FocusWindow(t2, a2));
                    }
                    return true;
                case "pid":
                    if (target == IntPtr.Zero || !IsWindow(target)) { Say("err not-attached"); return true; }
                    uint pid; GetWindowThreadProcessId(target, out pid);
                    Say("ok pid=" + pid);
                    return true;
                case "detach":
                    Restore();
                    Say("ok");
                    return true;
                case "close":
                    if (target != IntPtr.Zero && IsWindow(target)) PostMessage(target, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                    Say("ok");
                    return true;
                case "ping":
                    Say("ok");
                    return true;
                case "quit":
                    Restore();
                    Say("ok");
                    return false;
                default:
                    Say("err unknown " + cmd);
                    return true;
            }
        }
        catch (Exception e)
        {
            Say("err " + e.GetType().Name + " " + e.Message.Replace('\n', ' '));
            return true;
        }
    }

    static void Main(string[] args)
    {
        try { Console.OutputEncoding = new UTF8Encoding(false); } catch { }
        EnsureQueue();
        bool inJob = false;
        IsProcessInJob(IntPtr.Zero, IntPtr.Zero, out inJob);
        Console.Error.Write(string.Format("# env tid={0} qs=0x{1} inJob={2}\n", GetCurrentThreadId(), GetQueueStatus(0x04FF).ToString("x"), inJob ? 1 : 0));
        Console.Error.Flush();
        if (args.Length > 0)
        {
            /* 一次性用法：命令行给一条命令，跑完就退（脚本调试方便） */
            Do(string.Join(" ", args));
            return;
        }
        string line;
        while ((line = Console.In.ReadLine()) != null)
        {
            if (!Do(line)) break;
        }
        Restore();
    }
}
