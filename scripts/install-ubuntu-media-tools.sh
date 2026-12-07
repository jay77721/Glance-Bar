#!/usr/bin/env bash
# Dependency setup for the hosted Ubuntu 24.04 media validation jobs.
set -euo pipefail

packages=(ffmpeg vlc-bin vlc-plugin-base playerctl "$@")
options=(-y --no-install-recommends -o Acquire::Retries=0 -o Acquire::http::Timeout=10 -o Acquire::https::Timeout=10)

# The hosted VLC/WebKit set is about 123 MB. Give transfers minutes to finish
# on a slow mirror while the HTTP inactivity timeout handles stalled connections.
# The two download windows plus the index refresh total at most 22 minutes
# before termination grace. Installation from the cache runs outside timeout.
if sudo timeout --kill-after=10s 8m apt-get "${options[@]}" --download-only install "${packages[@]}"; then
  sudo apt-get "${options[@]}" --no-download install "${packages[@]}"
  exit 0
fi

echo "The runner mirror could not supply the media packages. Retrying from Ubuntu's Azure archive."
scratch=$(mktemp -d)
trap 'sudo rm -rf -- "$scratch"' EXIT
chmod 755 "$scratch"
mkdir "$scratch/lists" "$scratch/sources.d"
cat > "$scratch/ubuntu.sources" <<'SOURCES'
Types: deb
URIs: http://azure.archive.ubuntu.com/ubuntu/
Suites: noble noble-updates noble-security noble-backports
Components: main restricted universe multiverse
Architectures: amd64
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
SOURCES
chmod 644 "$scratch/ubuntu.sources"
options+=(-o "Dir::Etc::sourcelist=$scratch/ubuntu.sources" -o "Dir::Etc::sourceparts=$scratch/sources.d" -o "Dir::State::lists=$scratch/lists")
sudo timeout --kill-after=10s 2m apt-get "${options[@]}" -o APT::Update::Error-Mode=any update
sudo timeout --kill-after=10s 12m apt-get "${options[@]}" --download-only install "${packages[@]}"
sudo apt-get "${options[@]}" --no-download install "${packages[@]}"
