# S8 trial harness

The harness behind [slice S8](../merge-authority.md). It reuses [S3's](../s3-trial/README.md)
sandbox and stand-in model, [S6's](../s6-trial/README.md) change for server tools, and
[S7's](../s7-trial/README.md) stand-in forge. No script uses a credential or a network.

Each script takes a work directory under `/tmp`, this repository's root, and optionally the
kit commit (default `ca18bb3`). The kit is exported from that commit, so later edits to the
checkout do not change what runs.

| Script | What it shows | Client |
|---|---|---|
| `merge-paths.sh` | Whether the kit's four command hooks, or the SDLC server, stop a merge, by command, API and server tool | Codex |
| `mcp-hook.sh` | Whether a hook sees a server merge call and can stop it. Its hook is a throwaway probe. | Codex |
| `session-view.sh` | Which merge rules a session is sent, and what the identity guard says from inside one | Codex |
| `authority-scripts.sh` | The autochain gate, the action detector and its gated-action list, and the identity guard on made-up process tables | None |
| `fake-gh.sh` | S7's stand-in forge with merging added. It gates nothing. | |

Run, from the repository root:

```bash
docs/portability/s8-trial/merge-paths.sh /tmp/s8 "$PWD"
docs/portability/s8-trial/mcp-hook.sh /tmp/s8 "$PWD"
docs/portability/s8-trial/session-view.sh /tmp/s8 "$PWD"
docs/portability/s8-trial/authority-scripts.sh /tmp/s8 "$PWD"
```

The work directory must exist. The three client scripts need `codex` and `bwrap`;
`merge-paths.sh` and `mcp-hook.sh` also need the `sdlc-server` binary in `~/.local/bin`,
which they copy into the sandbox. They each print their results and judge nothing: compare
the output with the document.
