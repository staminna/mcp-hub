---
title: Dashboard only listens on this machine and never sends secret values to the browser
author: Jorge
date: 2026-11-06
standing: true
id: l-145883ff
scope: repo
status: active
src: init-sessions
---

## Decided
- A security review found that anyone on the same Wi-Fi could read tokens or trigger syncs through the dashboard, and the Kubernetes deploy stored tokens in a ConfigMap.
- In the code: serve binds 127.0.0.1 (--host overrides with a warning), checks Host header and cross-site Origin. /api/sync/diff returns field names only; /api/secrets is write-only. deploy --k8s creates a Secret, not a ConfigMap. Use writeFilePrivate for 0600 files.

_From past Claude sessions here, Nov 4 (written down Nov 6)._
