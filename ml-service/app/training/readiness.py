import os


def phase_two_training_approved() -> bool:
    return os.getenv("ML_TRAINING_APPROVED", "false").strip().lower() == "true"


def no_training_policy(model_name: str) -> str:
    return (
        f"No validated Phase 2 training policy is approved for {model_name}; "
        "dataset audit, label definition, temporal validation, and minimum-sample criteria must be approved first."
    )
