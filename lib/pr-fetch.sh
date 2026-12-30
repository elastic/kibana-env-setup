# ============================================================
#  pr-fetch.sh
#  Fetch a colleague's PR branch into the main Kibana checkout so `new` / `switch`
#  can build a worktree from it. Needs the GitHub CLI (gh) to look the PR up.
#  Two modes:
#    snapshot (default)  fetch refs/pull/<n>/head from upstream into a local branch (review only)
#    --fork              add the author's fork as a git remote and track their branch (push back)
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

# Print the PR number for "312797" or a PR URL (…/pull/312797, …/pull/312797/files). Return 1 otherwise.
parse_pr_ref() {
  local ref="$1" num
  if [[ "$ref" =~ ^[0-9]+$ ]]; then
    echo "$ref"; return 0
  fi
  num=$(echo "$ref" | sed -nE 's#^https?://github\.com/[^/]+/[^/]+/pull/([0-9]+)([/?#].*)?$#\1#p')
  [[ -n "$num" ]] || return 1
  echo "$num"
}

# owner/repo of the upstream remote (e.g. elastic/kibana), from either an ssh or https URL.
pr_repo_slug() {
  local url
  url=$(git -C "$KIBANA_MAIN_DIR" remote get-url upstream 2>/dev/null) || return 1
  echo "$url" | sed -E 's#^(git@github\.com:|https?://github\.com/)##; s#\.git$##'
}

# Look up PR $1 and set PR_NUMBER, PR_BRANCH, PR_OWNER, PR_REPO, PR_CROSS (true = from a fork),
# PR_STATE, PR_TITLE. "-" marks a missing owner/repo (the fork was deleted).
resolve_pr() {
  local num="$1" slug out
  if ! command -v gh >/dev/null 2>&1; then
    echo "${RED}Error:${NC} The GitHub CLI (gh) is needed to look up PRs. Install it and run: gh auth login"
    return 1
  fi
  slug=$(pr_repo_slug) || {
    echo "${RED}Error:${NC} No 'upstream' remote in $KIBANA_MAIN_DIR — cannot tell which repo PR #$num is in."
    return 1
  }
  out=$(gh pr view "$num" --repo "$slug" --json headRefName,headRepositoryOwner,headRepository,isCrossRepository,state,title \
    --jq '[.headRefName, (.headRepositoryOwner.login // "-"), (.headRepository.name // "-"), (.isCrossRepository | tostring), .state, .title] | @tsv' 2>/dev/null) || {
    echo "${RED}Error:${NC} Could not read PR #$num from $slug (wrong number, or gh is not logged in: gh auth status)."
    return 1
  }
  PR_NUMBER="$num"
  IFS=$'\t' read -r PR_BRANCH PR_OWNER PR_REPO PR_CROSS PR_STATE PR_TITLE <<< "$out"
  if [[ -z "$PR_BRANCH" ]]; then
    echo "${RED}Error:${NC} PR #$num has no head branch."
    return 1
  fi
}

# Set PR_REMOTE to the git remote that holds the PR branch, adding the author's fork if it is missing.
# A PR from the upstream repo itself uses 'upstream'. An existing remote that already points at the fork is reused.
add_pr_fork_remote() {
  local name url have fork_slug up_url
  if [[ "$PR_CROSS" != true ]]; then
    PR_REMOTE="upstream"; return 0
  fi
  if [[ "$PR_OWNER" == "-" || "$PR_REPO" == "-" ]]; then
    echo "${RED}Error:${NC} The fork behind PR #$PR_NUMBER was deleted — use --pr without --fork to review it."
    return 1
  fi
  fork_slug=$(echo "$PR_OWNER/$PR_REPO" | tr '[:upper:]' '[:lower:]')
  while IFS= read -r name; do
    [[ -n "$name" ]] || continue
    # raw configured URL (git remote get-url would apply the user's insteadOf rewrites, e.g. https → ssh)
    have=$(git -C "$KIBANA_MAIN_DIR" config --get "remote.$name.url" 2>/dev/null \
      | sed -E 's#^(git@github\.com:|https?://github\.com/)##; s#\.git$##' | tr '[:upper:]' '[:lower:]')
    if [[ "$have" == "$fork_slug" ]]; then
      PR_REMOTE="$name"; return 0
    fi
  done < <(git -C "$KIBANA_MAIN_DIR" remote)

  name="$PR_OWNER"
  if git -C "$KIBANA_MAIN_DIR" remote get-url "$name" &>/dev/null; then
    echo "${RED}Error:${NC} A remote named '$name' already exists but points somewhere else. Rename it (git remote rename $name <new>) and retry."
    return 1
  fi
  up_url=$(git -C "$KIBANA_MAIN_DIR" remote get-url upstream 2>/dev/null)
  if [[ "$up_url" == git@* ]]; then
    url="git@github.com:$PR_OWNER/$PR_REPO.git"
  else
    url="https://github.com/$PR_OWNER/$PR_REPO.git"
  fi
  git -C "$KIBANA_MAIN_DIR" remote add "$name" "$url" || return 1
  echo "${GREEN}✓${NC} Added remote '$name' → $url"
  PR_REMOTE="$name"
}

# Make the local branch $PR_BRANCH point at the PR head. $1 = true for --fork (also track the author's branch).
# Needs resolve_pr first. Never discards local commits: a diverged local branch is an error.
fetch_pr_branch() {
  local fork="$1" branch="$PR_BRANCH" sha cur
  if [[ "$PR_STATE" != "OPEN" ]]; then
    echo "${YELLOW}⚠${NC} PR #$PR_NUMBER is $PR_STATE."
  fi
  echo "${BLUE}→${NC} PR #$PR_NUMBER: ${BOLD}$PR_TITLE${NC}"

  if [[ "$fork" == true ]]; then
    add_pr_fork_remote || return 1
    echo "${BLUE}→${NC} Fetching ${BOLD}$PR_REMOTE/$branch${NC}..."
    git -C "$KIBANA_MAIN_DIR" fetch "$PR_REMOTE" "+refs/heads/$branch:refs/remotes/$PR_REMOTE/$branch" || {
      echo "${RED}Error:${NC} Failed to fetch $branch from remote '$PR_REMOTE'."
      return 1
    }
    sha=$(git -C "$KIBANA_MAIN_DIR" rev-parse "refs/remotes/$PR_REMOTE/$branch^{commit}")
  else
    echo "${BLUE}→${NC} Fetching PR #$PR_NUMBER head from upstream (snapshot)..."
    git -C "$KIBANA_MAIN_DIR" fetch upstream "pull/$PR_NUMBER/head" || {
      echo "${RED}Error:${NC} Failed to fetch PR #$PR_NUMBER from upstream."
      return 1
    }
    sha=$(git -C "$KIBANA_MAIN_DIR" rev-parse "FETCH_HEAD^{commit}")
  fi

  cur=$(git -C "$KIBANA_MAIN_DIR" rev-parse -q --verify "refs/heads/$branch^{commit}" 2>/dev/null)
  if [[ -z "$cur" ]]; then
    git -C "$KIBANA_MAIN_DIR" branch "$branch" "$sha" || return 1
    echo "${GREEN}✓${NC} Branch '$branch' created from the PR head"
  elif [[ "$cur" == "$sha" ]]; then
    echo "${GREEN}✓${NC} Local branch '$branch' is already at the PR head"
  elif git -C "$KIBANA_MAIN_DIR" merge-base --is-ancestor "$cur" "$sha"; then
    if git -C "$KIBANA_MAIN_DIR" branch -f "$branch" "$sha" 2>/dev/null; then
      echo "${GREEN}✓${NC} Local branch '$branch' fast-forwarded to the PR head"
    else
      echo "${YELLOW}⚠${NC} Local branch '$branch' is behind the PR head but checked out in a worktree — run 'git pull' there to update."
    fi
  elif git -C "$KIBANA_MAIN_DIR" merge-base --is-ancestor "$sha" "$cur"; then
    echo "${YELLOW}⚠${NC} Local branch '$branch' is ahead of the PR head — keeping your commits."
  else
    echo "${RED}Error:${NC} Local branch '$branch' has diverged from PR #$PR_NUMBER."
    echo "  Keep your work or delete it (git branch -D $branch) and re-run."
    return 1
  fi

  if [[ "$fork" == true ]]; then
    git -C "$KIBANA_MAIN_DIR" branch --set-upstream-to="$PR_REMOTE/$branch" "$branch" >/dev/null &&
      echo "${GREEN}✓${NC} '$branch' tracks $PR_REMOTE/$branch — git push goes to the author's branch"
  fi
}

# Print "<head branch>\t<number>\t<author>\t<title>" for each open PR whose head branch is exactly $1.
find_prs_by_branch() {
  local branch="$1" slug
  command -v gh >/dev/null 2>&1 || return 1
  slug=$(pr_repo_slug) || return 1
  gh pr list --repo "$slug" --state open --search "head:$branch" --limit 20 --json number,headRefName,author,title \
    --jq '.[] | [.headRefName, (.number | tostring), .author.login, .title] | @tsv' 2>/dev/null
}

# For a branch that exists nowhere locally: offer to fetch the single open PR with that head branch.
# Sets PR_NUMBER and returns 0 when the user accepts; returns 1 for no match, several matches or "no".
# Silent (returns 1) without gh or without a terminal, so the create-from-main fallback keeps working.
offer_pr_for_branch() {
  local branch="$1" hb num author title reply count=0
  local found_num="" found_author="" found_title=""
  [[ -t 0 ]] || return 1
  while IFS=$'\t' read -r hb num author title; do
    [[ "$hb" == "$branch" ]] || continue
    count=$((count + 1))
    if [[ $count -eq 1 ]]; then
      found_num="$num"; found_author="$author"; found_title="$title"
    else
      echo "${YELLOW}⚠${NC} Several open PRs use branch '$branch' (e.g. #$found_num, #$num) — pass one with --pr <number>."
      return 1
    fi
  done < <(find_prs_by_branch "$branch")
  [[ $count -eq 1 ]] || return 1
  printf "%s→%s Open PR #%s by %s: %s\n" "$BLUE" "$NC" "$found_num" "$found_author" "$found_title"
  printf "  Fetch it instead of creating '%s' from upstream/main? [Y/n] " "$branch"
  read -r reply
  case "$reply" in
    ""|[Yy]*) PR_NUMBER="$found_num"; return 0 ;;
    *)        return 1 ;;
  esac
}

# Used by new/switch right before their create-from-main fallback.
#   $1 branch  $2 PR number ("" if none given)  $3 use_fork (true/false)
# Explicit PR: fetch it. Branch unknown locally: offer a matching PR. After this the branch exists locally
# (or, when nothing applies, the caller's existing create-from-main code runs as before).
prepare_pr_branch() {
  local branch="$1" pr_num="$2" fork="$3"
  if [[ -n "$pr_num" ]]; then
    [[ "$PR_NUMBER" == "$pr_num" ]] || resolve_pr "$pr_num" || return 1   # callers that already looked it up skip the second gh call
    fetch_pr_branch "$fork"
    return $?
  fi
  if git -C "$KIBANA_MAIN_DIR" rev-parse --verify "$branch" &>/dev/null || \
     git -C "$KIBANA_MAIN_DIR" rev-parse --verify "refs/remotes/origin/$branch" &>/dev/null; then
    [[ "$fork" != true ]] || echo "${YELLOW}⚠${NC} --fork ignored: branch '$branch' already exists locally (use --pr <number> to attach the author's fork)."
    return 0
  fi
  if offer_pr_for_branch "$branch"; then
    resolve_pr "$PR_NUMBER" || return 1
    fetch_pr_branch "$fork"
    return $?
  fi
  if [[ "$fork" == true ]]; then
    echo "${RED}Error:${NC} --fork needs a PR, and none was found for '$branch'. Use --pr <number>."
    return 1
  fi
  return 0
}
