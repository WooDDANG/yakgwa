#!/bin/bash
# 사용: parallel_download.sh <url> <출력 파일> [구간 수]
# 큰 파일(ChEMBL)을 바이트 구간별로 병렬로 받고(이어받기 지원) 이어 붙인다.
# manifest에는 따로 등록해야 한다(manifest.upsert 또는 fetch.py의 curl 출처).
set -euo pipefail
url="$1"; out="$2"; parts="${3:-8}"

# macOS는 stat -f %z, Linux는 stat -c %s
fsize() { stat -f %z "$1" 2>/dev/null || stat -c %s "$1"; }

size=$(curl -4 -sIL "$url" | awk 'tolower($1)=="content-length:"{v=$2} END{gsub("\r","",v); print v}')
[ -n "$size" ] || { echo "no content-length"; exit 1; }
dir="$out.parts"; mkdir -p "$dir"
chunk=$(( (size + parts - 1) / parts ))
for i in $(seq 0 $((parts-1))); do
  start=$(( i * chunk )); end=$(( start + chunk - 1 )); [ $end -ge $size ] && end=$((size-1))
  f="$dir/$i"; want=$(( end - start + 1 ))
  ( while :; do
      have=$( [ -f "$f" ] && fsize "$f" || echo 0 )
      [ "$have" -ge "$want" ] && break
      curl -4 -s --retry 10 --retry-all-errors -r "$((start+have))-$end" "$url" >> "$f" || sleep 5
    done ) &
done
wait
for i in $(seq 0 $((parts-1))); do cat "$dir/$i"; done > "$out"
# 서버가 Range를 무시하면 크기가 어긋난다: 잘못된 출력은 지우고 실패로 끝낸다
if [ "$(fsize "$out")" -eq "$size" ]; then rm -rf "$dir"; echo "done $out $size"; else rm -f "$out"; echo "size mismatch"; exit 1; fi
