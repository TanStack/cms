---
'@tanstack/cms-ui-react': patch
---

Live interface pages mark themselves busy as soon as a collection event queues a refresh, rather than after the 100 ms batching delay, so "Refresh data" and component controls stay disabled until the refresh lands.
