# Aircraft Suitability Classifier Model Card

- Status: trained_synthetic_prototype
- Dataset: synthetic only; generated from documented rules.
- Intended use: experimental demonstration of a learned suitability-category classifier.
- Not intended for: aircraft availability, operator acceptance, flight safety, dispatch, or final charter pricing.
- Evaluation: held-out synthetic test set. Metrics describe learning of synthetic labels only and do not establish performance on real charter outcomes.
- Probability warning: balanced synthetic class probabilities are not calibrated real-world confidence.
- Operational facts: aircraft specifications must come from the current SkyLuxe Fleet database.
- Sensitive data: no customer, booking, or payment data is used in training.
- Promotion: this prototype cannot be marked production deployed by the general model deployment endpoint.
