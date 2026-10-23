#!/usr/bin/env sh
# Compatibility entry; implementation runs on Node.js.
exec node "$(dirname "$0")/check-deps.mjs" "$@"
