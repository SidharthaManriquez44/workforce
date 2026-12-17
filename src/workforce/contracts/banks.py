"""
Contract for employer career sites in the banking panel.
"""

from datetime import datetime
from urllib.parse import urlsplit

from .contracts import (
    IDENTIFIER,
    PROTOCOL,
    TZ,
    count,
    day,
    fields,
    instant,
    nonempty,
    require,
    strings,
    url,
)

BANK_PANEL = PROTOCOL["bank_panel"]
EMPLOYERS = BANK_PANEL["employers"]
FAMILIES = set(PROTOCOL["families"]) | set(BANK_PANEL["extra_families"])


def official_url(employer, address):
    bank = EMPLOYERS[employer]
    hosts = set(bank.get("additional_hosts", []))
    if bank["portal"]:
        hosts.add(urlsplit(bank["portal"]).hostname)
    return url(address) and urlsplit(address).hostname in hosts


def bank_identity(record):
    return record["employer"], record["requisition_id"].upper()


def validate_bank_run(run):
    fields(run, BANK_PANEL["capture_fields"], "Corte bancario")
    require(
        nonempty(run["run_id"]) and IDENTIFIER.fullmatch(run["run_id"]),
        "El corte bancario requiere un run_id estable.",
    )
    captured = day(run["date"])
    require(
        day(BANK_PANEL["start"])
        <= captured
        <= min(datetime.now(TZ).date(), day(PROTOCOL["window"]["end"])),
        "Fecha fuera del periodo del panel bancario.",
    )
    if run["observed_at"] is not None:
        observed = instant(run["observed_at"])
        require(
            observed <= datetime.now(TZ) and observed.astimezone(TZ).date() == captured,
            "observed_at debe corresponder a la fecha del corte en México.",
        )
    require(
        run["methodology_version"] == PROTOCOL["version"],
        "Protocolo bancario inválido.",
    )
    require(
        isinstance(run["coverage"], list) and bool(run["coverage"]),
        "Registre la cobertura de al menos un banco.",
    )
    require(isinstance(run["records"], list), "records debe ser una lista.")

    coverage = {}
    for source in run["coverage"]:
        fields(source, BANK_PANEL["coverage_fields"], "Cobertura bancaria")
        employer = source["employer"]
        require(
            isinstance(employer, str) and employer in EMPLOYERS,
            f"Empleador bancario desconocido: {employer}.",
        )
        require(employer not in coverage, f"Empleador bancario repetido: {employer}.")
        status = source["status"]
        require(
            status in ("completa", "parcial", "bloqueada", "pendiente"),
            "Cobertura inválida.",
        )
        require(nonempty(source["reason"]), "La cobertura bancaria requiere un motivo.")
        require(
            strings(source["source_urls"]), "Las fuentes bancarias deben ser una lista."
        )
        require(
            all(official_url(employer, address) for address in source["source_urls"]),
            "La cobertura bancaria requiere enlaces del portal oficial del empleador.",
        )
        require(
            status == "pendiente" or bool(source["source_urls"]),
            "Falta la fuente bancaria.",
        )
        reported = source["reported_count"]
        require(reported is None or count(reported), "Conteo corporativo inválido.")
        if status == "completa":
            require(
                count(reported)
                and strings(source.get("pages_reviewed"))
                and bool(source["pages_reviewed"])
                and nonempty(source.get("search_scope")),
                "La cobertura completa requiere total, páginas y alcance auditado.",
            )
        coverage[employer] = status
    seen = set()
    for record in run["records"]:
        fields(record, BANK_PANEL["record_fields"], "Requisición bancaria")
        employer = record["employer"]
        require(
            isinstance(employer, str)
            and coverage.get(employer) in ("completa", "parcial"),
            "La requisición requiere cobertura documental del empleador.",
        )
        identifier = record["requisition_id"]
        require(
            nonempty(identifier) and IDENTIFIER.fullmatch(identifier),
            "La requisición requiere su ID corporativo estable.",
        )
        key = bank_identity(record)
        require(key not in seen, "ID ATS repetido para el mismo empleador.")
        seen.add(key)
        for field in ("title", "location", "seniority", "evidence"):
            require(nonempty(record[field]), f"La requisición requiere {field}.")
        require(record["family"] in FAMILIES, "Especialidad bancaria inválida.")
        require(
            record["status"] in PROTOCOL["status_values"], "Estado bancario inválido."
        )
        require(
            record["evidence_type"] in BANK_PANEL["evidence_types"],
            "Tipo de evidencia inválido.",
        )
        require(
            official_url(employer, record["url"]), "La ficha bancaria debe ser oficial."
        )
        publication = record["first_published"]
        deadlines = [
            record.get(field) for field in ("application_deadline", "header_deadline")
        ]
        if publication is not None:
            require(
                day(publication) <= captured
                and nonempty(record.get("publication_evidence")),
                "La fecha de publicación requiere evidencia exacta.",
            )
        for deadline in deadlines:
            if deadline is not None:
                require(
                    publication is None or day(deadline) >= day(publication),
                    "Fecha límite inválida.",
                )
                day(deadline)
        if record["status"] != "no_verificable":
            require(
                record["evidence_type"] == "actual"
                and nonempty(record.get("status_evidence")),
                "El estado confirmado requiere comprobación directa en el corte.",
            )
        require(
            strings(record.get("technologies", [])), "Tecnologías bancarias inválidas."
        )
    return run
