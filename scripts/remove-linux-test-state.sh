# Remove only the private XDG state created by a Linux desktop smoke test.
remove_linux_test_state() {
  local state=$1 runtime=$2
  [[ -n "$state" && "$runtime" == "$state/"* ]] || return 1
  local portal="$runtime/doc"
  # The test bus shuts down before its document portal releases its FUSE mount.
  # Never descend into it. Give the service time to unmount on its own.
  for _ in {1..20}; do
    if ! mountpoint -q -- "$portal" && rm -rf --one-file-system -- "$state"; then
      return 0
    fi
    sleep 0.2
  done
  if mountpoint -q -- "$portal"; then
    [[ $(findmnt --noheadings --output FSTYPE --mountpoint "$portal") == fuse* ]] || return 1
    fusermount3 -uz "$portal" || return 1
  fi
  rm -rf --one-file-system -- "$state"
}
