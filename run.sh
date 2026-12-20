#!/bin/sh
# Set up on first use, then start the app. ./run.sh --check runs the self-check instead.
set -e
cd "$(dirname "$0")"

# Download models/$1 from $2 unless it is there already; $3 is the SHA-256 the file must have.
fetch() {
    if [ ! -f "models/$1" ]; then
        echo "Downloading $1"
        mkdir -p models
        curl -fsSL -o "models/$1.part" "$2"
        echo "$3  models/$1.part" | shasum -a 256 -c - >/dev/null
        mv "models/$1.part" "models/$1"
    fi
}

if ! cmp -s requirements.txt .venv/installed.txt; then
    echo "Installing Python packages"
    python3 -m venv .venv
    .venv/bin/python -m pip install --quiet --disable-pip-version-check -r requirements.txt
    cp requirements.txt .venv/installed.txt
fi
fetch face_landmarker.task \
    https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task \
    64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff

if [ "$1" = "--check" ]; then
    fetch test_face.png \
        https://raw.githubusercontent.com/scikit-image/scikit-image/v0.25.2/skimage/data/astronaut.png \
        88431cd9653ccd539741b555fb0a46b61558b301d4110412b5bc28b5e3ea6cb5
    exec .venv/bin/python -m tests.selfcheck
fi
exec .venv/bin/python -m eye_cursor "$@"
