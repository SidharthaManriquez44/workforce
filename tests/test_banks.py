from copy import deepcopy
from json import dumps, loads

import pytest

from src.workforce.contracts import PROTOCOL, Invalid
from src.workforce.contracts.banks import EMPLOYERS, validate_bank_run
from src.workforce.dashboard.analytics import bank_recruitment, overview, weekly_report
from src.workforce.dashboard.banks import analyze_banks
from src.workforce.storage import inbox


def requisition(bank="banorte", identifier="ATS123", status="no_verificable", **extras):
    return (
        dict(
            employer=bank,
            requisition_id=identifier,
            title="Ingeniero de Datos",
            family="Ingeniería de Datos",
            location="Ciudad de México",
            seniority="No informado",
            status=status,
            evidence_type="actual",
            url=EMPLOYERS[bank]["portal"],
            evidence="Ficha observada.",
            first_published=None,
            application_deadline=None,
        )
        | extras
    )


def bank_capture(
    day, records, *, untouched=False, employers=("banorte", "bbva", "santander")
):
    return {
        "run_id": f"bancos-{day}",
        "date": day,
        "observed_at": day + "T14:00:00Z",
        "methodology_version": PROTOCOL["version"],
        "records": records,
        "coverage": [
            {
                "employer": employer,
                "status": "pendiente" if untouched else "parcial",
                "reason": "Consulta de fichas.",
                "source_urls": [EMPLOYERS[employer]["portal"]],
                "reported_count": None,
            }
            for employer in employers
        ],
    }


def test_banks_deduplicate_ats_without_counting_historical_or_old_active_as_current():
    first = bank_capture(
        "2026-11-25",
        [
            requisition(
                status="activa", status_evidence="Postulación disponible verificada."
            ),
            requisition(
                "bbva", evidence_type="retrospectiva", application_deadline="2026-10-24"
            ),
        ],
    )
    later = bank_capture("2026-11-26", [requisition(identifier="ats123")])
    state = {"bank_runs": [validate_bank_run(run) for run in (first, later)]}
    before = analyze_banks(state, end="2026-11-25", employer="banorte")
    assert before["coverage"][0]["verified_open"] == 1
    output = analyze_banks(state, end="2026-11-26")
    assert output["observed"] == 2  # Same ID across two employers is distinct.
    assert output["retrospective"] == 1
    assert all(row["first_seen"] == "2026-11-25" for row in output["rows"])
    assert all(item["verified_open"] is None for item in output["coverage"])


def test_bank_history_keeps_revalidations_and_reports_pending_capture_dates():
    original = bank_capture("2026-11-25", [requisition()])
    duplicate = dict(
        original, run_id="repeat", records=[requisition(identifier="ats123")]
    )
    revalidation = bank_capture("2026-11-26", [requisition(identifier="ats123")])
    pending = bank_capture("2026-11-27", [], untouched=True)
    output = analyze_banks(
        {"bank_runs": [duplicate, pending, original, revalidation]}, end="2026-11-27"
    )
    assert output["observed"] == 1
    assert output["latest_date"] == "2026-11-26"
    assert output["latest_capture_date"] == "2026-11-27"
    assert output["daily"] == [
        {"date": "2026-11-25", "observed": 1},
        {"date": "2026-11-26", "observed": 1},
        {"date": "2026-11-27", "observed": None},
    ]


def test_banks_validate_sources_duplicate_ids_and_retrospective_status():
    run = bank_capture("2026-11-25", [requisition()])
    duplicate = deepcopy(run)
    duplicate["records"].append(requisition(identifier="ats123"))
    with pytest.raises(Invalid, match="ID ATS repetido"):
        validate_bank_run(duplicate)
    run["records"][0]["url"] = "https://example.org/not-an-official-ats"
    with pytest.raises(Invalid, match="ficha bancaria debe ser oficial"):
        validate_bank_run(run)
    history = bank_capture(
        "2026-11-25",
        [
            requisition(
                status="activa",
                evidence_type="retrospectiva",
                status_evidence="Archivada.",
            )
        ],
    )
    with pytest.raises(Invalid, match="comprobación directa"):
        validate_bank_run(history)


def test_expanded_bank_capture_coexists_with_original_panel():
    legacy = validate_bank_run(bank_capture("2026-11-25", [requisition()]))
    expanded = bank_capture(
        "2026-11-25", [requisition("nubank")], employers=("nubank", "inbursa")
    )
    expanded["run_id"] += "-ampliado"
    expanded["coverage"][1].update(status="pendiente", source_urls=[])
    validate_bank_run(expanded)
    output = analyze_banks({"bank_runs": [legacy, expanded]}, end="2026-11-25")
    assert output["observed"] == 2
    audit = next(c for c in output["coverage"] if c["employer"] == "inbursa")
    assert (audit["status"], audit["date"], audit["source_urls"]) == (
        "pendiente",
        "2026-11-25",
        [],
    )
    expanded["coverage"].append(dict(expanded["coverage"][0]))
    with pytest.raises(Invalid, match="repetido: nubank"):
        validate_bank_run(expanded)


def test_consultancies_overlap_only_with_an_explicit_bank_and_matching_ats():
    banks = analyze_banks(
        {"bank_runs": [bank_capture("2026-11-25", [requisition()])]}, end="2026-11-25"
    )
    common = dict(platform="OCC", market="México", canonical_id=None)
    rows = [
        dict(
            common,
            platform_id=str(i),
            recruitment={"channel": "consultoria", **evidence},
        )
        for i, evidence in enumerate(
            [
                {"bank_employer": "banorte", "bank_requisition_id": "ats123"},
                {"bank_employer": "banorte", "bank_requisition_id": "ATS123"},
                {"bank_employer": "banorte"},
                {"bank_employer": "bbva", "bank_requisition_id": "ATS123"},
                {},
            ]
        )
    ]
    rows[0]["canonical_id"] = "vacante-confirmada"
    rows.append(
        dict(
            rows[0],
            platform="LinkedIn",
            recruitment={"channel": "consultoria", "bank_employer": "banorte"},
        )
    )
    summary = bank_recruitment(rows, banks)
    assert summary["consultancies_without_bank"] == 1
    bank, other, *_ = summary["banks"]
    assert (bank["portal"], bank["consultancies"], bank["both"]) == (1, 2, 1)
    assert (other["portal"], other["consultancies"], other["both"]) == (None, 1, 0)


def test_inbox_retries_bank_delivery_rejected_by_previous_version(
    tmp_path, monkeypatch
):
    target = tmp_path / "bank_inbox" / "bank-ampliado.json"
    target.parent.mkdir()
    run = bank_capture("2026-11-25", [requisition("nubank")], employers=("nubank",))
    target.write_text(dumps(dict(run, kind="bank")))
    receipt = tmp_path / "receipts" / target.name
    receipt.parent.mkdir()
    receipt.write_text(
        dumps({"status": "rechazado", "error": "Empleador desconocido."})
    )
    monkeypatch.setenv("WORKFORCE_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(
        inbox,
        "save_bank_run",
        lambda document: {"bank_run_id": validate_bank_run(document)["run_id"]},
    )
    assert inbox.sync() == [receipt.name]
    assert loads(receipt.read_text())["status"] == "guardado"
    assert not inbox.sync()


def test_weekly_cuts_include_banks_in_the_same_date_range():
    state = {
        "runs": [],
        "historical": [],
        "bank_runs": [
            bank_capture("2026-11-24", [requisition(identifier="before")]),
            bank_capture("2026-11-25", [requisition(identifier="within")]),
        ],
    }
    report = weekly_report(state, "2026-11-25", "2026-12-01")
    assert report["metrics"]["observed"] == 0
    assert report["banks"]["observed"] == 1
    assert report["banks"]["cuts"] == 1


def test_overview_banks_follow_the_study_dates_and_ignore_platform_filters():
    state = {
        "runs": [],
        "historical": [],
        "reviews": [],
        "bank_runs": [
            bank_capture("2026-11-24", [requisition(identifier="baseline")]),
            bank_capture("2026-11-25", [requisition(identifier="in-range")]),
        ],
    }
    default = overview(state, as_of="2026-11-29")
    assert default["bank_summary"]["from"] == PROTOCOL["window"]["start"]
    assert default["bank_summary"]["observed"] == 1

    filtered = overview(state, {"platform": "OCC", "from": "2026-11-26"}, "2026-11-29")
    assert len(filtered["coverage"]) == 1
    assert len(filtered["bank_summary"]["coverage"]) == len(EMPLOYERS)
    assert filtered["bank_summary"]["observed"] == 0
