# AETHER aircraft suitability classifier

Status date: 2026-11-20  
Model status: `trained_synthetic_prototype`  
Dataset type: `synthetic`

## Purpose and boundary

This is SkyLuxe's first trained classifier in the AETHER service. It predicts one of `suitable`, `conditionally_suitable`, or `unsuitable` for a charter requirement and a Fleet aircraft specification. It is a research prototype trained from generated examples whose labels are created by explicit rules.

The model is not trained on genuine SkyLuxe charter outcomes. Its test metrics measure how well candidate classifiers approximate the synthetic label rules. Real-world performance is unknown. It does not establish aircraft availability, operator acceptance, flight safety, dispatch eligibility, or total charter price. A model prediction is not a booking confirmation.

The prior data audit's zero eligible real-world aircraft recommendation rows still applies. Synthetic training does not change that data readiness finding and does not qualify production training.

## Dataset generation and target definition

Generator: `ml-service/app/aether/synthetic_data.py`. Default dataset: 10,000 rows, seed 42017. It generates plausible ranges, capacities, speeds, hourly rates, categories and customer-request requirements. A transparent rule assigns the target:

- `unsuitable`: aircraft capacity is below passenger count, range is more than 20% below required range, or a supplied budget is exceeded by more than 50%.
- `conditionally_suitable`: no unsuitable rule applies, but spare capacity is below two seats, range margin is below 15%, rate exceeds 85% of a supplied budget, or requested and listed categories differ.
- `suitable`: capacity, range and budget margins meet the rules and there is no category mismatch.

Candidates are rule-labelled and rejection-sampled to produce an even class distribution. Class balancing is artificial and does not represent the prevalence of real outcomes. Optional budget, speed, requested category, mission type, and derived values may be missing; the shared preprocessing pipeline imputes them explicitly. Required passenger count and required route distance are validated. No PII is generated. The generator neither reads nor writes MongoDB.

## Features and units

Feature transformation is shared by dataset generation and API inference in `ml-service/app/aether/features.py`.

| Feature | Unit / source | Notes |
|---|---|---|
| `passengers` | People; request | Required. |
| `required_range_km` | Kilometres; request | Required exact one-way route range. |
| `max_hourly_budget_usd` | USD/hour; request | Optional. |
| `capacity` | Seats; Fleet `capacity` | Optional at model boundary; source of truth is reloaded Fleet record. |
| `range_km` | Kilometres; converted from Fleet range | Fleet strings with `nm`/`nmi` use 1 nm = 1.852 km. Unknown units remain missing. |
| `speed_kmh` | km/hour; Fleet speed | Mach values use 1 Mach = 1,225.044 km/h as a nominal standard-atmosphere reference; this is not an operational cruise-speed claim. Unknown units remain missing. |
| `hourly_rate_usd` | USD/hour; Fleet hourly rate | Missing/invalid rate remains missing. |
| `capacity_margin` | Seats | Capacity minus requested passengers. |
| `range_margin_ratio` | Unitless | Range divided by required range minus one. |
| `budget_to_rate_ratio` | Unitless | Budget divided by rate; missing if either is absent. |
| `capacity_meets_requirement` | 0/1 | Missing when capacity or passenger count is unavailable. |
| `range_meets_requirement` | 0/1 | Missing when aircraft range is unavailable. |
| `budget_exceeded` | 0/1 | Missing when budget or rate is unavailable. |
| `aircraft_category` | Fleet `classType` / synthetic category | Categorical. |
| `requested_category` | Optional request | Categorical. |
| `mission_type` | Optional request | Categorical. |

The Fleet schema has no reliable baggage-capacity field, so baggage is excluded. Existing speed values often use Mach; the documented conversion is only a normalization feature, not a certified speed fact.

## Training and selection

Training is separate from inference and is invoked with:

```bash
cd ml-service
.venv/bin/pip install -r requirements.txt -r requirements-dev.txt
.venv/bin/python -m scripts.train_aircraft_suitability --rows 10000 --seed 42017 --register-mongo
```

The pipeline uses numeric median imputation, scaling, categorical constant imputation, one-hot encoding, and the classifier in one scikit-learn `Pipeline` with a `ColumnTransformer`. The pipeline artifact is the only preprocessing path used for inference. A stratified 70/15/15 split isolates train, validation and final test. Three-fold stratified cross-validation and a small fixed grid tune each candidate on training data. Selection uses validation macro-F1, with unsuitable-class recall and accuracy as tie-breakers. The selected pipeline is refit on train plus validation; final metrics are computed on the untouched test partition.

Compared models:

1. Logistic Regression baseline.
2. Random Forest Classifier.
3. HistGradientBoosting Classifier.

All seeds are fixed. Test metrics, validation metrics, cross-validation results, class-level scores, confusion matrix, classification report, ROC-AUC OVR, multiclass Brier score, log loss, and permutation feature importance are generated by the run and saved with the artifacts. Metrics must be displayed with the label: **Synthetic test-set performance - not validated on real SkyLuxe charter outcomes.**

## Artifact and registry

Versioned artifact directory: `ml-service/artifacts/aircraft_suitability_classifier/1.0.0/`.

Files include `model.joblib` (estimator and preprocessing), `metadata.json`, `training_config.json`, `candidate_comparison.json`, `test_metrics.json`, `confusion_matrix.csv`, `feature_importance.json`, and `MODEL_CARD.md`. The synthetic CSV and generation metadata are written under `ml-service/data/synthetic/`. A JSON registry is saved beside the version directory; `--register-mongo` also stores model-only metadata in the existing MongoDB `ml_model_registry` collection. Synthetic rows are never inserted into operational collections.

The registry status is `trained_synthetic_prototype`; the model is not `deployed`. The general model training and deployment API blocks this model from production lifecycle operations. The versioned artifact remains loadable by the experimental inference endpoint. `AETHER_AIRCRAFT_MODEL_DIR` overrides the default artifact directory.

Artifacts use joblib/pickle serialization and must only be loaded from the trusted project artifact path. Do not accept model artifacts uploaded by users.

## API and application integration

Internal service endpoints require the shared `ML_SERVICE_TOKEN`:

- `GET /internal/v1/models/aircraft-suitability/status`
- `POST /internal/v1/models/aircraft-suitability/predict`

The prediction input contains a `request` object (`passengers`, exact `required_range_km`, optional `max_hourly_budget_usd`, optional requested category/mission) and an `aircraft` object (capacity, range km, speed km/h, hourly rate USD, and category). Pydantic rejects unknown fields and out-of-range values. API output includes model name/version/status, synthetic data type, predicted class, probabilities produced by the loaded estimator, their calibration limitation, and limitations.

The member-facing Node route is `POST /api/v1/jets/suitability/predict`. It requires an authenticated user, applies rate limiting, takes the aircraft ID rather than client-supplied aircraft specs, reloads the current `Fleet` document, normalizes its measurements, and calls FastAPI with a server-held token. The Next.js proxy forwards only the member authorization header and request. ML service secrets never reach the browser.

The Aircraft Advisor's existing deterministic route and ranking are unchanged. An optional experimental panel asks for exact passenger count and route distance, and evaluates each currently listed baseline aircraft. It clearly labels the synthetic prototype and probabilities. If the model service is unavailable, it displays an explicit unavailable message and leaves the baseline intact; it never relabels a heuristic as ML or treats a prediction as availability.

## Evaluation report

Actual run: 10,000 generated rows (seed 42017), balanced at 3,333 conditionally suitable, 3,334 suitable, and 3,333 unsuitable. The stratified split was 7,000 train, 1,500 validation, and 1,500 test; final refit used 8,500 train plus validation rows.

| Candidate | 3-fold training CV macro-F1 | Validation macro-F1 |
|---|---:|---:|
| Logistic Regression | 0.8348 | 0.8269 |
| HistGradientBoosting | 0.9844 | 0.9900 |
| Random Forest | 0.9887 | 0.9900 |

Random Forest was selected by validation macro-F1 and the configured tie-breakers. On the untouched **synthetic** test partition (n=1,500), it produced accuracy 0.9947, macro precision 0.9947, macro recall 0.9947, macro-F1 0.9947, weighted-F1 0.9947, macro one-vs-rest ROC-AUC 0.99996, multiclass Brier score 0.0246, and log loss 0.0789. By class, F1 was 0.9920 for conditionally suitable (500 samples), 0.9920 for suitable (500), and 1.0000 for unsuitable (500). Confusion matrix rows and columns are ordered suitable, conditionally suitable, unsuitable: `[[493, 7, 0], [1, 499, 0], [0, 0, 500]]`.

These are synthetic test-set performance only. The generated labels follow explicit rules and classes are balanced by construction, so strong scores show that the pipeline learned the generator's rule boundary. They do not indicate accuracy in actual flight operations or customer decisions. The balanced synthetic prevalence also means the predicted probabilities are not calibrated real-world confidence. Exact run outputs are in the versioned `test_metrics.json`, `candidate_comparison.json`, and `confusion_matrix.csv` artifacts.

## Responsible use and next data gate

- Show the synthetic-data disclosure anywhere predictions are shown.
- Never infer availability, operator acceptance, safety, or total cost from this model.
- Do not treat the probabilities as real-world confidence or calibrated risk.
- Keep MongoDB Fleet as the operational source of truth.
- To evaluate real-world performance, first obtain authorized and consented charter outcomes, define reliable suitability labels, perform a data-quality review, and evaluate on a time-separated real test set.
- Do not replace the heuristic baseline or mark the prototype production deployed on the strength of synthetic metrics.
