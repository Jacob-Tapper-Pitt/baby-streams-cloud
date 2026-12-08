"""CloudWatch custom metrics as Embedded Metric Format log lines (no API
call; CloudWatch Logs turns them into metrics). Never any prompt or answer."""
import json
import sys
import time


def emf(metrics: dict, dims: dict, namespace="BabyStreams", out=sys.stdout):
    dimensions = {"Service": "llm", **dims}
    line = {
        "_aws": {"Timestamp": int(time.time() * 1000), "CloudWatchMetrics": [{
            "Namespace": namespace, "Dimensions": [list(dimensions.keys())],
            "Metrics": [{"Name": k, "Unit": "Milliseconds" if k.endswith("Ms") else "Count"} for k in metrics],
        }]},
        **dimensions, **metrics,
    }
    out.write(json.dumps(line) + "\n")
    out.flush()
    return line
