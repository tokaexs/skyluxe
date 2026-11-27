import argparse
import json

from app.aether.training import train_model
from app.aether.synthetic_data import DEFAULT_ROWS, DEFAULT_SEED


def main():
    parser = argparse.ArgumentParser(description="Generate and train the synthetic AETHER aircraft suitability prototype.")
    parser.add_argument("--rows", type=int, default=DEFAULT_ROWS)
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED)
    parser.add_argument("--register-mongo", action="store_true", help="Write model metadata only to the existing MongoDB ml_model_registry collection.")
    args = parser.parse_args()
    result = train_model(rows=args.rows, seed=args.seed, register_mongo=args.register_mongo)
    print(json.dumps(result, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
