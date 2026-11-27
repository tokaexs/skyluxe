from math import sqrt
from typing import Optional


def regression_metrics(actual: list[float], predicted: list[float]) -> dict:
    if len(actual) != len(predicted) or not actual:
        raise ValueError("Evaluation requires equal, non-empty actual and predicted values")
    errors = [float(a) - float(p) for a, p in zip(actual, predicted)]
    mae = sum(abs(error) for error in errors) / len(errors)
    rmse = sqrt(sum(error * error for error in errors) / len(errors))
    mean = sum(actual) / len(actual)
    denominator = sum((float(value) - mean) ** 2 for value in actual)
    r2 = 1 - sum(error * error for error in errors) / denominator if denominator else None
    return {"mae": mae, "rmse": rmse, "r2": r2, "samples": len(actual)}


def ndcg_at_k(relevance: list[float], k: Optional[int] = None) -> float:
    if not relevance:
        raise ValueError("NDCG requires at least one relevance value")
    limit = k or len(relevance)
    observed = relevance[:limit]
    ideal = sorted(relevance, reverse=True)[:limit]
    def dcg(values):
        return sum((2 ** float(value) - 1) / __import__("math").log2(index + 2) for index, value in enumerate(values))
    ideal_score = dcg(ideal)
    if ideal_score == 0:
        return 0.0
    return dcg(observed) / ideal_score
