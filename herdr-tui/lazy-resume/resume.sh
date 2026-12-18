#!/bin/sh
# Start saved agent sessions in the focused tab, once per pane per server run.
h=${HERDR_BIN_PATH:-herdr}
done="$HERDR_PLUGIN_STATE_DIR/resumed"
[ "$HERDR_PLUGIN_EVENT" = startup ] && : > "$done"

# Lock only while picking panes so overlapping focus events never start one twice.
todo=$(
  flock 9
  "$h" api snapshot | jq -r '.result.snapshot | .focused_tab_id as $t | .panes[]
    | select(.tab_id == $t and .agent == null and .agent_session != null)
    | [.pane_id, .agent_session.agent, .agent_session.value] | @tsv' |
  while IFS='	' read -r pane agent ref; do
    grep -qxF "$pane" "$done" 2>/dev/null && continue
    echo "$pane" >> "$done"
    printf '%s\t%s\t%s\n' "$pane" "$agent" "$ref"
  done
) 9>"$done.lock"

printf '%s\n' "$todo" | while IFS='	' read -r pane agent ref; do
  # Same commands herdr's native restore uses; refs are paths/ids without quotes.
  case $agent in
    omp) "$h" pane run "$pane" "omp --resume='$ref'" ;;
    claude) "$h" pane run "$pane" "claude --resume '$ref'" ;;
  esac
done
