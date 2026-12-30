#!/usr/bin/env bash
# ============================================================
#  test-pr-fetch.sh — tests for lib/pr-fetch.sh (new/switch --pr and --fork)
#
#  Uses throwaway local git repos as "upstream" and "the colleague's fork" and a fake
#  `gh` on PATH, so nothing touches the network.
# ============================================================

_SELF_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")")" && pwd)"
source "$_SELF_DIR/test-helpers.sh"
source "$PROJECT_DIR/lib/colors.sh"

for _fn in parse_pr_ref pr_repo_slug resolve_pr add_pr_fork_remote fetch_pr_branch find_prs_by_branch offer_pr_for_branch prepare_pr_branch; do
  load_fn "$_fn"
done

# ── Fixture ───────────────────────────────────────────────
# upstream.git: main + refs/pull/7/head (a PR from the fork); fork.git: the PR branch "feat/x".
# The https URL the code builds for the fork is redirected to fork.git with insteadOf.
G="git -c user.email=t@t -c user.name=t"
git init -q --bare -b main "$TEST_DIR/upstream.git"
git init -q --bare "$TEST_DIR/fork.git"
git init -q -b main "$TEST_DIR/seed"
$G -C "$TEST_DIR/seed" commit -q --allow-empty -m base
$G -C "$TEST_DIR/seed" push -q "$TEST_DIR/upstream.git" main
$G -C "$TEST_DIR/seed" checkout -q -b feat/x
$G -C "$TEST_DIR/seed" commit -q --allow-empty -m pr-work
$G -C "$TEST_DIR/seed" push -q "$TEST_DIR/fork.git" feat/x
$G -C "$TEST_DIR/seed" push -q "$TEST_DIR/upstream.git" feat/x:refs/pull/7/head
PR_SHA=$(git -C "$TEST_DIR/seed" rev-parse HEAD)

new_checkout() {   # fresh main checkout whose 'upstream' is upstream.git
  rm -rf "$TEST_DIR/kibana"
  git clone -q "$TEST_DIR/upstream.git" "$TEST_DIR/kibana" 2>/dev/null
  git -C "$TEST_DIR/kibana" remote rename origin upstream
  git -C "$TEST_DIR/kibana" config url."$TEST_DIR/fork.git".insteadOf "https://github.com/shahzad/kibana.git"
  KIBANA_MAIN_DIR="$TEST_DIR/kibana"
}

mkdir -p "$TEST_DIR/bin"
cat > "$TEST_DIR/bin/gh" <<'EOF'
#!/usr/bin/env bash
# fake gh: "pr view 7" answers like the real --jq output (branch, owner, repo, cross, state, title)
[[ "$1 $2 $3" == "pr view 7" ]] && printf 'feat/x\tshahzad\tkibana\ttrue\tOPEN\tDefer delete\n' && exit 0
exit 1
EOF
chmod +x "$TEST_DIR/bin/gh"
PATH="$TEST_DIR/bin:$PATH"


describe "pr-fetch — PR references"

it "parse_pr_ref accepts a number or a PR URL and rejects anything else"
  r="$(parse_pr_ref 312797)|$(parse_pr_ref https://github.com/elastic/kibana/pull/312797/files)"
  parse_pr_ref feat/branch >/dev/null; r+="|$?"
  assert_eq "312797|312797|1" "$r"


describe "pr-fetch — snapshot mode (default)"

it "creates the local branch at the PR head and does not add a remote or tracking"
  new_checkout
  resolve_pr 7 >/dev/null && fetch_pr_branch false >/dev/null
  r="$(git -C "$KIBANA_MAIN_DIR" rev-parse feat/x)"
  [[ "$(git -C "$KIBANA_MAIN_DIR" remote | tr '\n' ' ')" == "upstream " ]] && r+=" no-remote"
  git -C "$KIBANA_MAIN_DIR" rev-parse --abbrev-ref feat/x@{upstream} &>/dev/null || r+=" no-tracking"
  assert_eq "$PR_SHA no-remote no-tracking" "$r"

it "refuses a local branch that diverged from the PR, and leaves it untouched"
  new_checkout
  git -C "$KIBANA_MAIN_DIR" branch -q --no-track feat/x upstream/main
  $G -C "$KIBANA_MAIN_DIR" worktree add -q "$TEST_DIR/wt-div" feat/x
  $G -C "$TEST_DIR/wt-div" commit -q --allow-empty -m local-only
  before="$(git -C "$KIBANA_MAIN_DIR" rev-parse feat/x)"
  resolve_pr 7 >/dev/null; fetch_pr_branch false >/dev/null; rc=$?
  assert_eq "1:$before" "$rc:$(git -C "$KIBANA_MAIN_DIR" rev-parse feat/x)"


describe "pr-fetch — --fork mode"

it "adds the author's fork once, fetches their branch and tracks it for git push"
  new_checkout
  resolve_pr 7 >/dev/null && fetch_pr_branch true >/dev/null
  fetch_pr_branch true >/dev/null   # second run: reuses the remote, no error
  r="$(git -C "$KIBANA_MAIN_DIR" rev-parse feat/x) $(git -C "$KIBANA_MAIN_DIR" rev-parse --abbrev-ref feat/x@{upstream})"
  r+=" $(git -C "$KIBANA_MAIN_DIR" remote | grep -c '^shahzad$')"
  assert_eq "$PR_SHA shahzad/feat/x 1" "$r"

it "reuses an existing remote that already points at the fork, whatever it is called"
  new_checkout
  git -C "$KIBANA_MAIN_DIR" remote add shaz https://github.com/shahzad/kibana.git
  resolve_pr 7 >/dev/null && fetch_pr_branch true >/dev/null
  assert_eq "shaz/feat/x" "$(git -C "$KIBANA_MAIN_DIR" rev-parse --abbrev-ref feat/x@{upstream})"


describe "pr-fetch — branch-name lookup"

it "prepare_pr_branch does nothing for an unknown branch without a terminal (falls back to create-from-main)"
  new_checkout
  prepare_pr_branch brand/new "" false >/dev/null; rc=$?
  assert_eq "0:" "$rc:$(git -C "$KIBANA_MAIN_DIR" branch --list brand/new)"

it "prepare_pr_branch --fork errors instead of silently creating from main when no PR matches"
  new_checkout
  prepare_pr_branch brand/new "" true >/dev/null; rc=$?
  assert_eq "1" "$rc"


print_summary
