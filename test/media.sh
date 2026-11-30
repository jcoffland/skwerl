#!/bin/sh
# Copyright (C) 2026 Joseph Coffland
# SPDX-License-Identifier: GPL-3.0-or-later

# Test audio in every container the editor can page a long clip out of, made
# with ffmpeg so that ffprobe can be asked what the right answers are.
#
# Not checked in: they are a couple of megabytes and ffmpeg makes them in a
# second.  test/demux.js skips itself where they are missing.
set -e
here=$(cd "$(dirname "$0")" && pwd)
out="$here/.media"

mkdir -p "$out"

sine() {
  ffmpeg -v error -f lavfi -i "sine=frequency=$2:duration=$3:sample_rate=48000" \
    -f lavfi -i "sine=frequency=$4:duration=$3:sample_rate=48000" \
    -filter_complex "[0][1]amerge=inputs=2" -c:a pcm_s16le "$1" -y
}

sine "$out/t.wav" 440 12 660

ffmpeg -v error -i "$out/t.wav" -c:a libmp3lame -b:a 128k "$out/t-cbr.mp3" -y
ffmpeg -v error -i "$out/t.wav" -c:a libmp3lame -q:a 4  "$out/t-vbr.mp3" -y
ffmpeg -v error -i "$out/t.wav" -ac 1 -c:a libmp3lame -b:a 96k \
  "$out/t-mono.mp3" -y
ffmpeg -v error -i "$out/t.wav" -c:a aac     -b:a 128k "$out/t.m4a"  -y
ffmpeg -v error -i "$out/t.wav" -c:a libopus -b:a 96k  "$out/t.webm" -y
ffmpeg -v error -i "$out/t.wav" -c:a libopus -b:a 96k  "$out/t.opus" -y

# Opus in an mp4, which is what the app's own recorder writes: the setup a
# decoder needs is stored differently there and has to be moved back across
ffmpeg -v error -i "$out/t.wav" -c:a libopus -b:a 96k -f mp4 "$out/t-opus.mp4" -y

# 24-bit and float wav, which are read without a decoder at all
ffmpeg -v error -i "$out/t.wav" -c:a pcm_s24le "$out/t24.wav" -y
ffmpeg -v error -i "$out/t.wav" -c:a pcm_f32le "$out/t32f.wav" -y

# Noise, which no predictor fits: the partitions that escape to raw samples are
# only written for a stretch like this one
ffmpeg -v error -f lavfi -i "anoisesrc=d=4:c=pink:r=48000:a=0.9" \
  -f lavfi -i "anoisesrc=d=4:c=white:r=48000:a=0.9" \
  -filter_complex "[0][1]amerge=inputs=2" -c:a pcm_s16le "$out/n.wav" -y

# Silence, and a clip whose low eight bits are all zero -- the constant
# subframe and the wasted-bits count, neither of which a sine writes
ffmpeg -v error -f lavfi -i "sine=frequency=1:duration=3:sample_rate=48000" \
  -af volume=0 -ac 2 -c:a pcm_s16le "$out/sil.wav" -y
ffmpeg -v error -i "$out/t.wav" -af volume=0.02 -c:a pcm_u8 "$out/w8.wav" -y
ffmpeg -v error -i "$out/w8.wav" -c:a pcm_s16le "$out/wasted.wav" -y

# FLAC, which is read here frame by frame (see src/algo/FlacFile.js).  Each is
# made from the wav beside it, so the decoded samples must match it exactly.
for f in t n sil wasted; do
  ffmpeg -v error -i "$out/$f.wav" -c:a flac "$out/$f.flac" -y
done

ffmpeg -v error -i "$out/t.wav" -c:a flac -compression_level 12 \
  "$out/t12.flac" -y
ffmpeg -v error -i "$out/t24.wav" -c:a flac -sample_fmt s32 "$out/t24.flac" -y

# One channel, where there is no stereo difference to write
ffmpeg -v error -i "$out/t.wav" -ac 1 -c:a pcm_s16le "$out/t-mono.wav" -y
ffmpeg -v error -i "$out/t-mono.wav" -c:a flac "$out/t-mono.flac" -y

# 8-bit, which ffmpeg's encoder will not write and the flac tool will
command -v flac >/dev/null && flac -s -f -o "$out/f8.flac" "$out/w8.wav"

# ...and one written into a pipe, which is a stream an encoder could not go
# back and fill in the length of: STREAMINFO says nothing but zero
ffmpeg -v error -i "$out/t.wav" -c:a flac -f flac pipe:1 > "$out/stream.flac"

echo "made $(ls "$out" | wc -l) files in $out"
