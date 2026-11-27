import argparse
import json
from pathlib import Path

from app.aether.synthetic_data import DEFAULT_ROWS, DEFAULT_SEED, write_dataset


def main():
    parser = argparse.ArgumentParser(description="Generate only the reproducible synthetic AETHER aircraft suitability dataset.")
    parser.add_argument("--rows", type=int, default=DEFAULT_ROWS)
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "data" / "synthetic")
    args = parser.parse_args()
    print(json.dumps(write_dataset(args.output, rows=args.rows, seed=args.seed), indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
