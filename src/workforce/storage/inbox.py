"""
Durable handoff between scheduled runs and the Docker-hosted database.
"""

import json
import os
from datetime import datetime
from pathlib import Path

from ..contracts import PROTOCOL, TZ, Invalid, day, require
from ..dashboard.analytics import analyze
from .files import write_json
from .storage import read_state, save_bank_run, save_historical, save_run, save_weekly

BANK_INBOX_REVISION = 2


def data_dir():
    return Path(os.getenv("WORKFORCE_DATA_DIR", "data"))


def process(document):
    require(isinstance(document, dict), "Se esperaba un objeto JSON.")
    kind = document.get("kind", "run")
    if kind == "run":
        return save_run(document)
    if kind == "bank":
        return save_bank_run(document)
    if kind == "historical":
        return save_historical(document.get("source"))
    if kind == "weekly":
        start, end = document.get("period_start"), document.get("period_end")
        require(
            [start, end] in PROTOCOL["cuts"], "El periodo no corresponde a un corte."
        )
        require(
            day(end) <= datetime.now(TZ).date(),
            "El corte aún no llega a su fecha de cierre.",
        )
        return save_weekly(start, end)
    raise Invalid("Tipo de entrega inválido.")


def sync():
    root = data_dir()
    received = []
    candidates = sorted(
        [*(root / "inbox").glob("*.json"), *(root / "bank_inbox").glob("*.json")]
    )
    # Capture and historical documents precede weekly consolidation.
    for path in sorted(candidates, key=lambda item: item.name.startswith("weekly-")):
        receipt = root / "receipts" / path.name
        is_bank = path.parent.name == "bank_inbox"
        if receipt.exists():
            if not is_bank:
                continue
            previous = json.loads(receipt.read_text(encoding="utf-8"))
            if (
                previous.get("status") != "rechazado"
                or previous.get("bank_inbox_revision") == BANK_INBOX_REVISION
            ):
                continue
        try:
            document = json.loads(path.read_text(encoding="utf-8"))
            result = process(document)
            if "run_id" in result:
                state = read_state()
                stored = next(
                    run for run in state["runs"] if run["run_id"] == result["run_id"]
                )
                result["persisted_records"] = len(stored["records"])
                result["persisted_platforms"] = len(stored["coverage"])
                result["dashboard_metrics"] = analyze(state)["metrics"]
            output = {"status": "guardado", "result": result}
        except (Invalid, json.JSONDecodeError) as exc:
            output = {"status": "rechazado", "error": str(exc)}
            if is_bank:
                output["bank_inbox_revision"] = BANK_INBOX_REVISION
        write_json(receipt, output)
        received.append(receipt.name)
    return received
