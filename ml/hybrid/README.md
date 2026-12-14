# FurFeel hybrid (semi-synthetic) small-dog stress dataset — v2

Replaces the fully synthetic v1 (`ml/synthetic/`). Real public data is used in three ways:
real rows in the dataset, real numbers for every physiological parameter, and real dogs for testing.

## Real sources (all CC BY 4.0)
| Source | What it gives | How we use it |
|---|---|---|
| Invoxia Dog Health Vitals, Zenodo 10.5281/zenodo.8020390 (Jarkoff, Lorre & Humbert 2023) | 40 dogs, 1,123 five-minute recordings at home: ECG heartbeat times + video-counted breathing | 343 two-minute windows from the 6 dogs ≤12 kg go into the dataset as REAL rows; their medians seed 6 "digital twin" dogs |
| Shimamura et al., Zenodo 10.5281/zenodo.19383015 (2026) | 4 dogs × 4 trials, RR intervals before / during / after an animal-assisted session, salivary cortisol, behaviour | Stress effect sizes (HR ×1.44, RMSSD ×0.60, SDNN ×0.66 during vs before) and external test set |
| Chetboul, Humbert, Dougoud & Lorre 2025, Front. Vet. Sci. 12:1667355 | Resting HR/breathing of 703 dogs at home; dogs ≤10 kg: HR 65 [61–69], breathing 17.2 [15–20] | Baseline distributions; night/day and age factors |

Raw files: `ml/real_data/invoxia/`, `ml/real_data/shimamura_hrv_stress/`.

## Pipeline
1. `python3 extract_real.py` → `data/real_invoxia_windows.csv`, `data/real_shimamura_windows.csv` (2-min HR, RMSSD, SDNN, breathing from beat times; noisy-ECG segments skipped)
2. `python3 generate_hybrid.py` → `data/hybrid_small_dog_telemetry.csv`, `data/hybrid_dogs.csv`, `data/calibration_params.json`, vet review sheet
3. `python3 evaluate_hybrid.py` → `data/evaluation_results.json`
4. `python3 make_figures.py` → `screenshots/`

## Composition (69,643 rows, 28 dogs)
- 50,400 synthetic rows (16 Philippine small-breed profiles, baselines drawn from real distributions)
- 18,900 synthetic-twin rows (6 dogs whose baselines are the measured values of real Invoxia dogs)
- 343 real rows (`data_source=real:invoxia_zenodo8020390`, `label_method=context_weak_label:lying_still_at_home`)
Every row has `data_source` and `label_method`. `gt_*` columns are simulation truth: drop before training.

## Sensor match (PPG + flex sensor)
Real values come from ECG and video, the reference methods that FurFeel's sensors try to match.
The generator first makes the TRUE value, then adds a sensor layer: PPG HR error 2 bpm + 6 bpm × motion,
pulse-rate-variability bias +6 % with 10–40 % spread growing with motion, flex breathing error 1 + 4 breaths/min × motion,
and HRV dropouts when the dog moves. True values stay in `gt_true_*`.

## Results (leave-dogs-out, 4 folds)
| Model | Accuracy | Macro F1 | Real resting rows called calm |
|---|---|---|---|
| rule-v1 | 0.45 | 0.30 | 95 % |
| RF without HRV | 0.81 | 0.58 | 99 % |
| RF with HRV | 0.81 | 0.58 | 97 % |

External check on the 4 real Shimamura dogs (physiology-only RF, those rows never used for training):
not-calm 10 % before, 82 % during, 19 % after the session; AUC during vs before = 0.95.

## Limitations (say these in the defense)
- The external check is partly circular: Shimamura group means set the stress effect sizes. Per-window results are still out-of-sample.
- Model stress change did NOT follow cortisol change (Spearman ρ = −0.76, n = 15 dog-trials). HR/HRV track arousal, not whether it is positive or negative; saliva cortisol also lags 15–30 min. This is why vet labels are required.
- Real rows cover only resting dogs; there is no public PPG + flex dataset of stressed small dogs. Stress rows remain simulated.
- Most Invoxia dogs are medium/large; only 6 are ≤12 kg (9–11.7 kg, no toy breeds).
- HRV did not add accuracy once realistic PPG noise was added (v1 showed +6 points without noise).
- Next: record Bochi and Charlotte with the collar and a manual count, and have the vet label `vet_review_blind_sample.csv`.

---
## v3: device-matched training set and the production model (rf-v1)
The team cannot record its own dogs, so this dataset IS the training data for the app's Random Forest.
It therefore has to look exactly like what the collar sends (firmware `furfeel_sensor.ino`, docs/08):

| Collar behaviour | How the training set reproduces it |
|---|---|
| reading every 2 s; classifier sees newest + last 5 | each row = newest reading + mean/sd/slope of last 5 |
| HR = average of last 8 PPG beat rates, blank on lost contact | noise resampled from the REAL 8-beat-average error of Invoxia small dogs (19,873 samples; sd 19.5 %), blank 4 % + 30 % × motion |
| breathing = flex breaths in 10 s × 6 | Poisson count × 6, misses breaths when moving |
| posture: lying sitting standing walking running trembling | same six classes (trembling in storms / fireworks / vet) |
| no HRV | HRV not used |
| per-dog baseline from dog_baselines, else global default | baseline with 8–10 % entry error; 20 % of dogs use defaults 65 bpm / 17 brpm |

Run: `python3 build_training_set.py` then `python3 train_rf_v1.py` → `model/rf_v1.joblib`, `model/rf_v1.json` (for the edge function), `data/rf_v1_results.json`.

| Leave-dogs-out | rule-v1 | rf-v1 |
|---|---|---|
| Accuracy | 0.40 | 0.72 |
| Macro F1 | 0.25 | 0.49 |
| Calm readings falsely flagged | 60 % | 21 % |
| High-stress readings caught (not calm) | 95 % | 98 % |
| Real resting dogs called calm | 50 % | 95 % |

Temperature/humidity check: calm readings on humid or hot readings are falsely flagged 17 % with these features vs 21 % without, so they stay (docs/08 lists them).
Recommendation: change `global_baselines` in classifier_config.json from 90 bpm / 24 brpm to 65 / 17 (real small-dog medians, Chetboul 2025).
