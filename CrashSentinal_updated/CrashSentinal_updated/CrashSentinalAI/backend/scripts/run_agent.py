import argparse
from pathlib import Path

from app.agents import investigator


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Run the autonomous CrashIntel investigator agent on a case JSON file."
    )
    parser.add_argument(
        "case_path",
        help="Path to the case JSON file (e.g., data/cases/case_02.json).",
    )
    parser.add_argument(
        "--verbose",
        action="store_true",
        help="Show planner_note free text for each trace step.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)

    result = investigator.run(args.case_path)
    saved_path = investigator.DEFAULT_RUNS_DIR / f"{result.case_id}.json"

    print(f"Case ID: {result.case_id}")
    print(f"Needs Human Attention: {result.needs_human_attention}")

    print("\n=== Final Route ===")
    if result.route is not None:
        print(f"Route: {result.route.route}")
        print(f"Reason Codes: {', '.join(result.route.reason_codes) or '-'}")
        print(f"Human Review Required: {result.route.human_review_required}")
        print(f"Final Claim Decision: {result.route.final_claim_decision}")
    else:
        print("Route: None")

    print("\n=== Risk Scores ===")
    if result.risk:
        for party, risk_res in result.risk.items():
            included_ids = [item.id for item in risk_res.included]
            print(f"{party}: {risk_res.score} (included={included_ids})")
    else:
        print("None")

    print("\n=== Findings ===")
    if result.findings:
        for finding in result.findings:
            print(
                f"- [{finding.kind}] {finding.party}: {finding.verdict}"
                + (f" ({finding.reason})" if finding.reason else "")
            )
            if finding.summary:
                print(f"  Summary: {finding.summary}")
            for ref in finding.source_references:
                print(f"  Source: {ref}")
    else:
        print("None")

    print("\n=== Review Flags ===")
    if result.review_flags:
        for flag in result.review_flags:
            print(f"- {flag}")
    else:
        print("None")

    print("\n=== Gaps ===")
    if result.gaps:
        for gap in result.gaps:
            print(f"- {gap.gap_id} [{gap.category}]: {gap.description}")
    else:
        print("None")

    print("\n=== Drafted Requests ===")
    if result.drafted_requests:
        for req in result.drafted_requests:
            print(f"- {req.gap_id} -> {req.recipient}: {req.text}")
    else:
        print("None")

    print("\n=== Trace ===")
    if result.trace:
        for entry in result.trace:
            print(
                f"Step {entry.step} | {entry.action} | {entry.status} | {entry.reason}"
            )
            if args.verbose and entry.planner_note:
                print(f"  planner_note: {entry.planner_note}")
    else:
        print("None")

    print(f"\nSaved run output: {Path(saved_path)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
