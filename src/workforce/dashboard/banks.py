"""
Requisition-based measures for the employer career sites.
"""

from collections import defaultdict
from datetime import datetime

from ..contracts import PROTOCOL, TZ, instant
from ..contracts.banks import BANK_PANEL, EMPLOYERS, bank_identity


def analyze_banks(state, start=None, end=None, employer=None):
    start = start or BANK_PANEL["start"]
    end = min(
        end or PROTOCOL["window"]["end"],
        PROTOCOL["window"]["end"],
        datetime.now(TZ).date().isoformat(),
    )
    employers = [employer] if employer else EMPLOYERS
    ordered = sorted(
        state.get("bank_runs", []),
        key=lambda run: (
            run["date"],
            instant(run["observed_at"]).timestamp()
            if run["observed_at"]
            else float("-inf"),
            run["run_id"],
        ),
    )
    first_seen, latest, audits, pending_audits = {}, {}, {}, {}
    daily_records, daily_audits = {}, defaultdict(dict)
    cuts = 0
    for run in ordered:
        captured = run["date"]
        if captured > end:
            break
        in_range = start <= captured
        measured = False
        for audit in run["coverage"]:
            bank = audit["employer"]
            if not in_range or bank not in employers:
                continue
            daily_records.setdefault(captured, set())
            dated_audit = dict(audit, date=captured, run_id=run["run_id"])
            if audit["status"] == "pendiente":
                pending_audits[bank] = dated_audit
            else:
                audits[bank] = dated_audit
                daily_audits[captured][bank] = audit
                measured = True
        cuts += measured
        for record in run["records"]:
            key = bank_identity(record)
            first_seen.setdefault(key, captured)
            if in_range and record["employer"] in employers:
                daily_records[captured].add(key)
                latest[key] = dict(
                    record,
                    first_seen=first_seen[key],
                    observed_date=captured,
                    run_id=run["run_id"],
                )

    rows = sorted(latest.values(), key=lambda row: row["observed_date"], reverse=True)
    coverage = []
    for key in employers:
        bank = EMPLOYERS[key]
        audit = (
            audits.get(key)
            or pending_audits.get(key)
            or {
                "employer": key,
                "status": "pendiente",
                "date": None,
                "reported_count": None,
                "source_urls": [bank["portal"]] if bank["portal"] else [],
                "reason": "Sin corte registrado para el rango.",
            }
        )
        bank_rows = [row for row in rows if row["employer"] == key]
        current_cut = [
            row
            for row in bank_rows
            if row["run_id"] == audit.get("run_id") and row["evidence_type"] == "actual"
        ]
        confirmed = sum(row["status"] == "activa" for row in current_cut)
        verified_zero = (
            audit["status"] == "completa"
            and len(current_cut) == audit["reported_count"]
            and all(row["status"] == "cerrada" for row in current_cut)
        )
        coverage.append(
            dict(
                audit,
                name=bank["name"],
                observed=len(bank_rows),
                retrospective=sum(
                    r["evidence_type"] == "retrospectiva" for r in bank_rows
                ),
                verified_open=confirmed if confirmed or verified_zero else None,
            )
        )

    daily = []
    for captured, records in daily_records.items():
        audits_today = daily_audits[captured]
        confirmed_empty = len(audits_today) == len(employers) and all(
            audit["status"] == "completa" and audit["reported_count"] == 0
            for audit in audits_today.values()
        )
        daily.append(
            {
                "date": captured,
                "observed": len(records) if records or confirmed_empty else None,
            }
        )

    return {
        "from": start,
        "to": end,
        "cuts": cuts,
        "coverage": coverage,
        "rows": rows,
        "observed": len(rows),
        "retrospective": sum(row["evidence_type"] == "retrospectiva" for row in rows),
        "latest_date": max((audit["date"] for audit in audits.values()), default=None),
        "latest_capture_date": max(daily_records, default=None),
        "daily": daily,
    }
