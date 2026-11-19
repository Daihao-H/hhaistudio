---
"openfilm": minor
---

Desktop: the installer no longer carries the CUDA runtime. The app probes the graphics card and downloads the matching CUDA package from the configured static server (resumable, SHA-256 checked, zstd + tar, atomic), verifies it starts, and falls back to DML (Vulkan) then CPU when it cannot. The app also updates itself from the same server's update manifest (`versionCode` comparison, optional or forced), and the upstream npm update channel is off in the app.
