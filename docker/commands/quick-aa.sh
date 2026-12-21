set -eu
. docker/lib/quick-browser.sh

start_browser r20p0
for transport in WS WT-S WT-D; do
  measure_browser "$transport" "$transport-1"
  measure_browser "$transport" "$transport-2"
done
report_browser aa
