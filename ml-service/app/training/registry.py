from typing import Callable

TRAINERS: dict[str, Callable] = {}


def register_trainer(model_name: str, trainer: Callable) -> None:
    if not callable(trainer):
        raise TypeError("Trainer must be callable")
    if model_name in TRAINERS:
        raise ValueError(f"Trainer already registered for {model_name}")
    TRAINERS[model_name] = trainer


def get_trainer(model_name: str):
    return TRAINERS.get(model_name)
