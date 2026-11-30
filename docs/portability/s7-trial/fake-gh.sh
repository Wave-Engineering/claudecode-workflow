#!/usr/bin/env bash
# S7: a stand-in `gh` that keeps state, so the precheck scripts, the ready hook and the
# SDLC server all read and write one made-up forge. State is in ../forge beside it:
# `draft` (true/false), `status/<sha>` (a precheck state) and `remote` (the path of the
# local bare repository whose branches are the "pushed" heads). It handles only the calls
# these cases make, and it gates nothing: like this part of a forge, it does what it is
# asked.
set -uo pipefail
f="$(dirname "$0")/../forge"
printf '%s\n' "$(printf '%s ' "$@" | tr '\n' ' ' | cut -c1-160)" >>"$f/gh.log"
remote="$(cat "$f/remote")"
branch=feature/10-here
head_of() { git --git-dir="$remote" rev-parse "refs/heads/$1"; }
pr_view() {
	jq -n --arg s "$(head_of "$branch")" --arg b "$branch" --argjson d "$(cat "$f/draft")" \
		'{id:"PR_node5", number:5, url:"https://github.com/example/scratch/pull/5",
		  headRefOid:$s, headRefName:$b, baseRefName:"main", title:"doc: trial change",
		  body:"Closes #10", isDraft:$d, state:"OPEN", isCrossRepository:false}'
}
status_of() {
	if [[ -f "$f/status/$1" ]]; then
		jq -n --arg s "$(cat "$f/status/$1")" --arg x "$(cat "$f/context/$1")" '{statuses:[{context:$x,state:$s}]}'
	else
		echo '{"statuses":[]}'
	fi
}
case "$1 ${2:-}" in
"api graphql")
	case "$*" in
	*markPullRequestReadyForReview*)
		echo false >"$f/draft"
		echo '{"data":{"markPullRequestReadyForReview":{"pullRequest":{"isDraft":false}}}}'
		;;
	*closingIssuesReferences*)
		jq -n --rawfile issue "$f/issue.md" \
			'{data:{repository:{nameWithOwner:"example/scratch", pullRequest:{body:"Closes #10",
			  closingIssuesReferences:{totalCount:1, nodes:[{number:10, body:$issue,
			    repository:{nameWithOwner:"example/scratch"}}]}}}}}'
		;;
	*)
		echo "fake gh: unhandled graphql" >&2
		exit 1
		;;
	esac
	;;
"api --paginate")
	# the jobs of the one run; `job` holds its conclusion
	jq -n --arg c "$(cat "$f/job")" '{jobs:[{name:"validate", conclusion:$c}]}'
	;;
"api -X")
	# gh api -X POST repos/<o>/<r>/statuses/<sha> -f state=<s> ...
	sha="${4##*/}"
	mkdir -p "$f/context"
	for a in "$@"; do
		# the description is not kept: status_of never returns one
		[[ "$a" == state=* ]] && echo "${a#state=}" >"$f/status/$sha"
		[[ "$a" == context=* ]] && echo "${a#context=}" >"$f/context/$sha"
	done
	echo '{}'
	;;
"api "*)
	case "$2" in
	repos/*/commits/*/status*)
		s="${2#*/commits/}"
		status_of "${s%%/status*}"
		;;
	repos/*/pulls/5)
		jq -n --arg s "$(head_of "$branch")" --arg b "$branch" --argjson d "$(cat "$f/draft")" \
			'{number:5, node_id:"PR_node5", draft:$d, state:"open", head:{sha:$s, ref:$b}, base:{ref:"main"}}'
		;;
	repos/*/git/ref/heads/*)
		jq -n --arg s "$(head_of "${2#*/git/ref/heads/}")" '{object:{sha:$s}}'
		;;
	repos/*/actions/runs\?head_sha=*)
		# there is a run only when the case wrote a job conclusion
		if [[ -f "$f/job" ]]; then
			s="${2#*head_sha=}"
			jq -n --arg s "${s%%&*}" --arg b "$branch" \
				'{workflow_runs:[{id:7, head_branch:$b, head_sha:$s}]}'
		else
			echo '{"workflow_runs":[]}'
		fi
		;;
	repos/*/releases/latest) echo '{"tag_name":"v0.0.0"}' ;;
	*)
		echo "fake gh: unhandled api: $2" >&2
		exit 1
		;;
	esac
	;;
"issue view")
	jq -n --rawfile b "$f/issue.md" \
		'{number:10, title:"doc: trial", state:"OPEN", url:"https://github.com/example/scratch/issues/10",
		  body:$b, labels:[]}'
	;;
"run list")
	if [[ -f "$f/job" ]]; then
		sha="$(head_of "$branch")"
		jq -n --arg c "$(cat "$f/job")" --arg s "$sha" --arg b "$branch" \
			'[{databaseId:7, name:"validate", workflowName:"Validate", status:"completed", conclusion:$c,
			   url:"https://github.com/example/scratch/actions/runs/7", headSha:$s, headBranch:$b,
			   createdAt:"2026-01-01T00:00:00Z", event:"push"}]'
	else
		echo '[]'
	fi
	;;
"pr ready") echo false >"$f/draft" ;;
"pr view") pr_view ;;
"pr create")
	draft=false
	for a in "$@"; do [[ "$a" == --draft ]] && draft=true; done
	echo "$draft" >"$f/draft"
	echo https://github.com/example/scratch/pull/5
	;;
"pr list")
	# `prbase` makes the branch's open PR visible, with that base
	if [[ -f "$f/prbase" ]]; then
		jq -n --arg b "$branch" --arg base "$(cat "$f/prbase")" \
			'[{number:5, title:"doc: trial change", state:"OPEN", headRefName:$b, baseRefName:$base,
			   url:"https://github.com/example/scratch/pull/5"}]'
	else
		echo '[]'
	fi
	;;
"repo view") echo main ;;
"issue edit") : ;;
*)
	echo "fake gh: unhandled: $*" >&2
	exit 1
	;;
esac
