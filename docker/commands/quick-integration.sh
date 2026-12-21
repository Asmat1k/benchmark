set -eu
. docker/lib/quick-browser.sh

start_browser r80p1
for transport in WS WT-S WT-D; do
  measure_browser "$transport" "$transport"
done
report_browser integration
