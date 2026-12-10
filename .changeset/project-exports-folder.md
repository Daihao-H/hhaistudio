---
"hhai-studio": patch
---

Studio: a project's exports go into `exports` inside the project's own folder — the directory chosen when the project was made — instead of a separate export folder that had to be picked again each time. The export dialog shows that folder and no longer offers another one; a folder remembered from an earlier version is ignored, so an export cannot land outside the project. Moving or renaming the project (or changing the projects library) moves its export folder with it, and reopening the project reads it back.
