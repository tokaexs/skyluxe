#!/usr/bin/env python3
"""Audit real MongoDB sources and export PII-minimized candidate datasets only."""
import argparse
import csv
import json
import os
from pathlib import Path
import sys

SERVICE_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE_ROOT))

from dotenv import load_dotenv
from pymongo import MongoClient

from app.config import MONGO_DATABASE
from app.datasets.audit import audit_sources
from app.datasets.builders import (
    build_charter_pricing_rows,
    build_customer_feature_rows,
    build_demand_rows,
    build_recommendation_rows,
)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True, help="Private output directory for audit CSV/JSON")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)
    uri = os.getenv("MONGODB_URI")
    if not uri:
        raise SystemExit("MONGODB_URI must be configured in the environment or root .env")
    client = MongoClient(uri, serverSelectionTimeoutMS=5000)
    client.admin.command("ping")
    db = client[MONGO_DATABASE]
    report = audit_sources(db)
    args.output.mkdir(parents=True, exist_ok=True)
    builders = {
        "aircraft_recommendation": build_recommendation_rows,
        "charter_pricing": build_charter_pricing_rows,
        "demand_forecasting": build_demand_rows,
        "customer_intelligence": build_customer_feature_rows,
    }
    for name, builder in builders.items():
        rows = builder(db)
        report["datasets"][name]["exported_rows"] = len(rows)
        if not rows:
            continue
        flattened = []
        for row in rows:
            output = {}
            for key, value in row.items():
                if isinstance(value, dict):
                    output.update({f"{key}_{subkey}": subvalue for subkey, subvalue in value.items()})
                elif key != "user_id":
                    output[key] = value
            flattened.append(output)
        fields = sorted({field for row in flattened for field in row})
        with (args.output / f"{name}.csv").open("w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=fields, extrasaction="ignore")
            writer.writeheader()
            writer.writerows(flattened)
    (args.output / "quality-report.json").write_text(json.dumps(report, indent=2, default=str) + "\n", encoding="utf-8")
    print(json.dumps({name: item["exported_rows"] for name, item in report["datasets"].items()}, sort_keys=True))
    client.close()


if __name__ == "__main__":
    main()
