#Requires -Version 5.1
<#
    环境变量整理：把「同一个名字、大小写不同」的环境变量收敛成一组。

    起因：.NET 建 ProcessStartInfo 时会按大小写不敏感的方式把父进程的环境塞进去，
    环境里同时有 HTTPS_PROXY 和 https_proxy 时它直接抛
    「已添加项。字典中的关键字:"HTTPS_PROXY"所添加的关键字:"https_proxy"」——
    于是 Start-Process 整个用不了（起不了进程、读不到退出码）。

    这不是本仓库的问题，是机器的环境：有代理的机器上，系统给一份大写、
    工具再塞一份小写，两份都在。QA 的脚本大量用 Start-Process，所以每个入口
    都要先收拾一下。

    用法：. "<这个文件的路径>"     （点源，函数进入当前作用域）

    函数名：Repair-CaseCollidingEnv，返回收敛了几组。
#>

function Repair-CaseCollidingEnv {
    $all = [System.Environment]::GetEnvironmentVariables()
    $groups = @{}
    foreach ($k in @($all.Keys)) {
        $lower = ([string]$k).ToLowerInvariant()
        if (-not $groups.ContainsKey($lower)) { $groups[$lower] = New-Object System.Collections.Generic.List[string] }
        [void]$groups[$lower].Add([string]$k)
    }
    $fixed = 0
    foreach ($lower in @($groups.Keys)) {
        $names = @($groups[$lower])
        if ($names.Count -lt 2) { continue }
        # 全小写的那份通常是后塞进来的重复项，留下写法规范的那个
        $keep = ($names | Where-Object { $_ -cne $_.ToLowerInvariant() } | Select-Object -First 1)
        if (-not $keep) { $keep = $names[0] }
        $value = [string]$all[$keep]
        # SetEnvironmentVariable 删名字时大小写不敏感，每删一次少一个同名项；
        # 名字固定用 $keep（不能拿数组下标取，超出长度会传空串报错），多删几次把这组清干净
        for ($i = 0; $i -lt ($names.Count + 2); $i++) { [System.Environment]::SetEnvironmentVariable($keep, $null, 'Process') }
        [System.Environment]::SetEnvironmentVariable($keep, $value, 'Process')
        $fixed++
    }
    return $fixed
}

function Clear-ElectronRunAsNode {
    <#
      把 ELECTRON_RUN_AS_NODE 从当前进程的环境里拿掉，返回原来的值（调用方要还原时用）。

      起因：打包的 app（Electron）当**应用**启动时，环境里不能有这个变量 ——
      有的话 exe 会当成纯 Node 跑：没有脚本参数就读 stdin，读到空就自己退了（退出码 0），
      于是不起窗口、不监听端口，看着像「app 起不来」。
      这变量是给「拿 app 当 Node 跑脚本」用的（tools\migrate、tools\diagnostics 那一套），
      跟「把 app 当应用启动」是互斥的两件事，不能同时开着。

      机器上什么时候会有它：某些基于 Electron 的工具（编辑器、自动化宿主）会给子进程设上，
      从那里面手工跑 QA 脚本就会撞上。

      用法：
        $old = Clear-ElectronRunAsNode
        try { ... 当应用启动 ... } finally { $env:ELECTRON_RUN_AS_NODE = $old }
    #>
    $old = [System.Environment]::GetEnvironmentVariable('ELECTRON_RUN_AS_NODE')
    [System.Environment]::SetEnvironmentVariable('ELECTRON_RUN_AS_NODE', $null, 'Process')
    return $old
}
