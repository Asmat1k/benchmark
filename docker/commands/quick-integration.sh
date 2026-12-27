set -eu
. docker/lib/quick-browser.sh

selection=$(quick_browser_analysis --prepare)
set -- $selection
start_browser "$1"
browser_timeout=$2
shift 2
for transport do
  measure_browser "$transport"
done
report_browser
