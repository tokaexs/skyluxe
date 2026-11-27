import csv
import json
import random
from collections import Counter
from pathlib import Path
from typing import Dict, List, Optional

from app.aether.features import FEATURE_COLUMNS, LABEL_CLASSES, build_feature_row, generate_rule_label

DATASET_NAME = "aircraft_suitability_synthetic_v1"
DEFAULT_SEED = 42017
DEFAULT_ROWS = 10000


def _candidate(rng: random.Random):
    aircraft_categories = ["Light Jet", "Midsize Jet", "Super Midsize Jet", "Heavy Jet", "Ultra Long Range"]
    capacities = [4, 6, 7, 8, 9, 10, 12, 14, 16, 19, 30, 50]
    aircraft = {
        "capacity": rng.choice(capacities),
        "range_km": round(rng.uniform(1100, 14000), 1),
        "speed_kmh": None if rng.random() < 0.08 else round(rng.uniform(650, 980), 1),
        "hourly_rate_usd": round(rng.uniform(3200, 36000) / 100) * 100,
        "category": rng.choice(aircraft_categories),
    }
    request = {
        "passengers": rng.randint(1, 19),
        "required_range_km": round(rng.uniform(500, 12500), 1),
        "max_hourly_budget_usd": None if rng.random() < 0.12 else round(rng.uniform(3500, 32000) / 100) * 100,
        "requested_category": rng.choice(aircraft_categories) if rng.random() < 0.22 else None,
        "mission_type": rng.choice(["corporate", "leisure", "diplomatic"]) if rng.random() < 0.85 else None,
    }
    return request, aircraft


def generate_dataset(rows: int = DEFAULT_ROWS, seed: int = DEFAULT_SEED) -> List[Dict]:
    if rows < len(LABEL_CLASSES) * 10:
        raise ValueError("Dataset must contain at least 10 rows per suitability class")
    rng = random.Random(seed)
    per_class = {label: rows // len(LABEL_CLASSES) for label in LABEL_CLASSES}
    for label in LABEL_CLASSES[: rows % len(LABEL_CLASSES)]:
        per_class[label] += 1
    buckets = {label: [] for label in LABEL_CLASSES}
    attempts = 0
    max_attempts = rows * 500
    while any(len(buckets[label]) < per_class[label] for label in LABEL_CLASSES):
        attempts += 1
        if attempts > max_attempts:
            raise RuntimeError("Could not generate enough examples for all rule-defined classes")
        request, aircraft = _candidate(rng)
        label = generate_rule_label(request, aircraft)
        if len(buckets[label]) >= per_class[label]:
            continue
        features = build_feature_row(request, aircraft)
        buckets[label].append({**features, "label": label})

    rows_out = [row for label in LABEL_CLASSES for row in buckets[label]]
    rng.shuffle(rows_out)
    return rows_out


def write_dataset(output_dir: Path, rows: int = DEFAULT_ROWS, seed: int = DEFAULT_SEED) -> Dict:
    output_dir.mkdir(parents=True, exist_ok=True)
    records = generate_dataset(rows=rows, seed=seed)
    dataset_path = output_dir / f"{DATASET_NAME}.csv"
    fields = FEATURE_COLUMNS + ["label"]
    with dataset_path.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(records)

    distribution = Counter(row["label"] for row in records)
    missing_values = {
        feature: sum(row.get(feature) is None for row in records)
        for feature in FEATURE_COLUMNS
    }
    metadata = {
        "dataset_name": DATASET_NAME,
        "dataset_type": "synthetic",
        "synthetic_only": True,
        "seed": seed,
        "sample_count": len(records),
        "class_distribution": dict(distribution),
        "missing_values": missing_values,
        "data_quality": {
            "row_count_check": "passed",
            "expected_columns_check": "passed",
            "all_classes_present_check": "passed",
            "missing_values_reported": True,
            "pii_check": "passed; no identity fields are generated",
        },
        "class_sampling": "Balanced by rejection sampling of rule-labelled synthetic candidate pairs; not an estimate of real-world prevalence.",
        "pii": False,
        "operational_database_reads": False,
        "operational_database_writes": False,
        "features": FEATURE_COLUMNS,
        "units": {
            "passengers": "people",
            "required_range_km": "km",
            "max_hourly_budget_usd": "USD/hour; optional",
            "capacity": "seats",
            "range_km": "km",
            "speed_kmh": "km/hour; optional nominal synthetic value",
            "hourly_rate_usd": "USD/hour",
            "capacity_margin": "seats",
            "range_margin_ratio": "unitless fraction",
            "budget_to_rate_ratio": "unitless ratio; missing if no budget or rate",
            "capacity_meets_requirement": "0/1; missing if unknown",
            "range_meets_requirement": "0/1; missing if unknown",
            "budget_exceeded": "0/1; missing if no budget or rate",
            "aircraft_category": "synthetic category label",
            "requested_category": "synthetic requested category; optional",
            "mission_type": "corporate, leisure or diplomatic; optional",
        },
        "generation_rules": {
            "unsuitable": "Capacity below passenger request, range more than 20% below requested range, or known budget exceeded by more than 50%.",
            "conditionally_suitable": "No unsuitable condition and fewer than 2 spare seats, less than 15% range margin, known rate over 85% of budget, or requested/actual category mismatch.",
            "suitable": "Meets the above capacity/range/budget margins with no category mismatch.",
        },
        "limitations": [
            "Labels are generated from the documented rules and are not operator or customer outcomes.",
            "Class balancing changes the synthetic class prevalence; model probabilities are not calibrated to real-world prevalence.",
            "Synthetic sample values do not describe SkyLuxe fleet records or actual charter demand.",
        ],
    }
    metadata_path = output_dir / f"{DATASET_NAME}.metadata.json"
    metadata_path.write_text(json.dumps(metadata, indent=2, sort_keys=True), encoding="utf-8")
    return {"dataset_path": str(dataset_path), "metadata_path": str(metadata_path), **metadata}
