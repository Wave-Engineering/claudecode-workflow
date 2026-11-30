#!/usr/bin/env bash
# Read-only: hash the real home's client settings, hook, instruction and skill files.
# Prints "<sha256>  <path relative to HOME>" lines, sorted. Reads no credential file.
set -uo pipefail
cd "$HOME" || exit 1
{
	for f in .claude/settings.json .claude/CLAUDE.md .claude/statusline-command.sh \
		.codex/config.toml .codex/AGENTS.md .codex/hooks.json; do
		if [[ -e "$f" ]]; then
			sha256sum "$f"
		else
			printf 'absent  %s\n' "$f"
		fi
	done
	for d in .claude/scripts .claude/skills .codex/hooks .codex/rules .codex/skills .agents/skills; do
		if [[ -d "$d" ]]; then
			# -xdev keeps the walk on this filesystem.
			timeout 60 find "$d/" -xdev -type f -not -path '*/__pycache__/*' -print0 |
				xargs -0 -r sha256sum
		else
			printf 'absent  %s/\n' "$d"
		fi
	done
} | LC_ALL=C sort -k2
