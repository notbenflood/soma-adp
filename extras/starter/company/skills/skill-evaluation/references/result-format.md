# Result format

In the task output, save each case under an eval directory, for example:

    iteration-1/eval-0/with_skill/run-1/grading.json
    iteration-1/eval-0/without_skill/run-1/grading.json

Use new_skill and old_skill for a version comparison. Store the same number of runs for each case in both arms. Grading files use the following fields:

    {
      "expectations": [
        {"text": "The exported file contains all required rows", "passed": true, "evidence": "Compared against the fixture"}
      ],
      "summary": {"passed": 1, "failed": 0, "total": 1, "pass_rate": 1.0},
      "timing": {"total_duration_seconds": 10.2, "total_tokens": 1000}
    }

Omit unmeasured timing fields. A sibling timing.json may carry measured duration and token totals. The helper writes benchmark.json and benchmark.md, with candidate-minus-baseline deltas. A metric is marked unmeasured when any run in its arm lacks it.

Run from the skill directory with the path to the iteration folder where both arms are recorded:

    python3 scripts/aggregate_benchmark.py "$benchmark_dir" --skill-name "$skill_name"

Inspect the per-case evidence as well as the summary. A pass-rate change by itself does not establish that the skill is useful.
