#!/usr/bin/env zsh
# ============================================================
#  dev-start.sh — tmux + git worktree manager for Kibana
#
#  USAGE:
#    Sessions:
#      (no args)                              start/attach all sessions (+ recover orphaned worktrees)
#      switch <branch> [--remote|--serverless[=type]] [--name=<dir>]  switch kibana-feat to a branch
#                                             (--name=<dir>: worktree folder name, default = branch name)
#      new <branch> [--full] [--remote|--serverless[=type]] create worktree + hotfix session
#                                             (--serverless: oblt|security|es, default oblt; Docker ES)
#      attach <branch>                        attach to an existing session
#      kill <branch> [--keep-data|--delete-data]  kill session + remove worktree (+ its ES data)
#      kill-all                               kill ALL kibana-* sessions
#      recover                                recreate sessions for orphaned worktrees
#      prune                                  remove orphaned worktrees (no active session)
#    Operations:
#      stop [all|main|feat|branch]            stop ES + Kibana (sessions, worktrees and data stay)
#      restart <main|feat|branch> [--no-watch]  restart ES + Kibana (--no-watch skips file watcher; use for QA/screenshot restarts when FSEvents fails)
#      renew [--cluster-name <n>] [--session <t>] [--save]  refresh remote ES credentials
#      sync [main|feat|branch|all] [--remote|--local]  regenerate kibana.dev.yml from template (creates it for a branch worktree that has none)
#      clean [main|feat|name|all|--orphans]   list or delete ES data folders
#      doctor                                 check the setup (tools, config, Kibana checkout, ports, disk)
#    Info:
#      list                                   sessions, worktrees & port assignments
#      status                                 health check — ping ES + Kibana
#      setup                                  interactive config wizard
#      help                                   show help
#
#  LAYOUT (everything is found relative to this file, nothing to install):
#    dev-start.sh              this entry point: loads lib/ and commands/, then routes the command
#    lib/                      settings, colors and helpers shared by the commands
#    commands/                 one file per command (cmd_<name>), plus its private helpers
#    scripts/                  kbn-start.sh, run-data.sh, run-checks.sh, generate-monitors.js, sync-skill.sh
#    config/                   kibana.dev.yml.template and the .example files
#    ~/.kibana-dev.conf        your settings; ~/.kibana-dev-state is the auto-managed feat state
#
#  GENERATED PER WORKTREE:
#    config/kibana.dev.yml     Kibana port config
#    .cursor/mcp.json          Playwright-mcp config with correct Kibana URL
#
#  WINDOWS PER SESSION (full):
#    0: servers   [left: ES+bootstrap  |  right: Kibana (auto-started)]
#    1: scripts   [left: synthetics    |  middle: SLO data  |  right: APM data]
#    2: git       [single pane]
#    3: editor    [single pane — vim, config files]
#    4: checks    [top-left: eslint | top-right: type check | bottom: jest]
#    5: ftr       [left: ftr server    |  right: ftr runner]
#
#  WINDOWS PER SESSION (lightweight):
#    0: servers   [left: ES+bootstrap  |  right: Kibana (auto-started)]
#    1: scripts   [left: synthetics    |  middle: SLO data  |  right: APM data]
#    2: git       [single pane]
#    3: editor    [single pane]
# ============================================================


# ── Where things live ─────────────────────────────────────
# DEV_START_DIR is this script's real folder (also when started through a symlink or the kdev
# alias). Set it here, at the top level: inside a function zsh's $0 is the function name.
DEV_START_DIR="${0:A:h}"
if [[ ! -d "$DEV_START_DIR/lib" || ! -d "$DEV_START_DIR/commands" ]]; then
  echo "dev-start.sh: lib/ and commands/ must sit next to it ($DEV_START_DIR). Is the folder complete?" >&2
  exit 1
fi
# DEV_START_CMD is how to spell this script in hints. A script cannot see shell aliases, so
# look for the kdev alias (written by setup) in ~/.zshrc and point to this script. Otherwise
# "./dev-start.sh" only works from its own folder, so from anywhere else show the full path
# (home shortened to ~).
if [[ -f "$HOME/.zshrc" ]] && grep -Eq "^[[:space:]]*alias[[:space:]]+kdev=.*dev-start\.sh" "$HOME/.zshrc"; then
  DEV_START_CMD="kdev"
elif [[ "$PWD" == "$DEV_START_DIR" ]]; then
  DEV_START_CMD="./dev-start.sh"
else
  DEV_START_CMD="${DEV_START_DIR/#$HOME/~}/dev-start.sh"
fi

# ── Load ──────────────────────────────────────────────────
# lib/ is loaded in a fixed order (config first, as in the original single file, then colors);
# commands/ only define functions, so their order does not matter.
for _f in config colors state ports kibana-config docker versions tmux servers pr-fetch; do
  source "$DEV_START_DIR/lib/$_f.sh"
done
for _f in "$DEV_START_DIR"/commands/*.sh; do
  source "$_f"
done
unset _f

# ── FIRST-RUN DETECTION ───────────────────────────────────
# If no config file and not running setup/help, nudge the user
if [[ ! -f "$KIBANA_DEV_CONF" && "${1:-main}" != "setup" && "${1:-main}" != "renew" && "${1:-main}" != "restart" && "${1:-main}" != "help" && "${1:-main}" != "doctor" && "${1:-}" != "--help" ]]; then
  echo ""
  echo "${YELLOW}⚠${NC}  No config file found. Run the setup wizard to configure paths and ports:"
  echo "     ${GREEN}${DEV_START_CMD} setup${NC}"
  echo ""
  echo "   Using defaults for now. Press Ctrl-C to cancel, or wait to continue..."
  sleep 3
fi

# ── ROUTER ────────────────────────────────────────────────
case "${1:-main}" in
  main|--with-main) [[ "${1:-}" == "--with-main" ]] && START_MAIN=true; cmd_main ;;
  setup)       cmd_setup ;;
  restart)     shift; cmd_restart "$@" ;;
  stop)        shift; cmd_stop "$@" ;;
  renew)       shift; cmd_renew "$@" ;;
  switch)      shift; cmd_switch "$@" ;;
  new)         shift; cmd_new "$@" ;;
  attach)      cmd_attach "$2" ;;
  list)        cmd_list ;;
  status)      cmd_status ;;
  sync)        shift; cmd_sync "$@" ;;
  clean)       cmd_clean "$2" ;;
  kill)        shift; cmd_kill "$@" ;;
  kill-all)    cmd_kill_all ;;
  recover)     cmd_recover ;;
  prune)       cmd_prune ;;
  doctor)      cmd_doctor ;;
  help|--help) print_help ;;
  *)
    echo "${RED}Unknown command:${NC} $1"
    print_help
    exit 1
    ;;
esac
