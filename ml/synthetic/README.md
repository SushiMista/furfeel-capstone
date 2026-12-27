# Synthetic small-dog stress telemetry (rf-v1 training data)

> **SYNTHETIC DATA — not real dogs, not vet-validated.** Every row has `data_source = synthetic`.
> Labels are provisional until a licensed veterinarian reviews `data/vet_review_blind_sample.csv`.
> Do not present results from this data as clinical accuracy.

## Files (`data/`)
| File | What it is |
|---|---|
| `synthetic_small_dog_telemetry.csv` | 50,400 readings: 16 small dogs × 7 days × 07:00–22:00 Manila time, one summarized reading every 2 min |
| `synthetic_small_dogs.csv` | Dog profiles: breed, age, weight, brachycephalic, temperament, aircon, per-dog baseline HR / RR / HRV, device code |
| `vet_review_blind_sample.csv` | 400 readings (100 per label) with labels **hidden**, plus blank `vet_stress_level`, `vet_confidence_1to5`, `vet_notes` columns for the vet |
| `vet_review_answer_key.csv` | Our labels for those 400 rows. **Do not give this file to the vet.** |

## Columns in the telemetry file
- **Same as `docs/Sample Telemetry Dataset.csv` / `telemetry_readings`:** `dog_name, breed, size_class, device_code, captured_at (UTC), heart_rate_bpm, respiratory_rate_bpm, motion_activity, posture, ambient_temperature_c, humidity_percent, battery_percent, is_valid`
- **HRV (new; not yet in `telemetry_readings` or the firmware payload):** `hrv_rmssd_ms`, `hrv_sdnn_ms`. These are pulse-rate variability from the MAX30102 over each 2-min window. Blank (~5% of rows) when the dog moves too much for a clean PPG window.
- **Label (train on this):** `stress_level` ∈ calm / mild / moderate / high
- **Baseline to compare against:** `rule_v1_score, rule_v1_level, rule_v1_fired_rules`, computed from `packages/shared/classifier_config.json` using each dog's own baseline
- **Generator internals — DROP before training (they leak the answer):** `gt_scenario, gt_latent_stress, gt_exertion`

## How the labels are made
Labels do **not** come from the rule-v1 thresholds, so the Random Forest isn't just relearning our rules.
Each dog lives through a simulated week of scenarios: sleep, rest, walks, play, visitors and doorbells, car rides, grooming, a vet visit, separation while the owner is at work, two thunderstorms (shared by all dogs), and a fiesta fireworks night.
Each scenario sets a hidden **stress** level and a separate hidden **exertion** level, scaled by the dog's temperament (calm / neutral / anxious).
Sensor values depend on stress **and** exertion **and** heat (brachycephalic breeds pant more in heat) **plus** noise. The label depends only on hidden stress.

That gives the cases where fixed rules fail:
- **Play and walks:** high HR, RR and motion, but labeled **calm**. Rule-v1 calls these mild to high.
- **Fireworks and storms:** many dogs freeze or hide, so motion is low, but they're labeled **high**.
- **Humid Manila mornings:** humidity above 80% adds +1 under rule-v1 even when the dog is fine.

**HRV behavior.** Research on dogs shows stressors raise heart rate and lower RMSSD (Katayama et al. 2016; Zupan et al. 2016), and HRV is higher during sleep (Kis et al. 2014). The generator follows that:
- **RMSSD** drops mainly with negative stress. Median by scenario: sleep ~88 ms, rest ~66 ms, vet visit and fireworks ~22 ms.
- **SDNN** drops more with exertion and excitement, so play has low SDNN (~31 ms) but moderate RMSSD (~36 ms). This lets the model tell happy-excited from scared.
- Heat lowers both slightly. Per-dog baselines scale with resting HR and age.

Also simulated: respiratory sensor dropouts (blank RR, ~1%), out-of-range HR glitches (`is_valid = false`), PPG motion artifacts during movement, battery drain, and aircon versus non-aircon homes.

## Quick result (seed 42)
A Random Forest trained on 12 dogs and tested on 4 unseen dogs (Kimchi, Tofu, Pepper, Ollie), using HR/RR/RMSSD/SDNN ratios to each dog's baseline, motion, posture, temperature, humidity and 10-minute trends:

| | Accuracy | Macro F1 |
|---|---|---|
| rule-v1 | 0.59 | 0.36 |
| Random Forest, no HRV | 0.83 | 0.66 |
| Random Forest + HRV | 0.89 | 0.79 |

With HRV, the top features are 10-min mean RMSSD ratio, HR ratio and RMSSD ratio. Per-class F1: calm 0.95, mild 0.64, moderate 0.69, high 0.87.
Label mix: calm 79%, mild 11%, moderate 6%, high 4%. Use `class_weight="balanced"` and report per-class precision and recall, not just accuracy.
**Always split by dog** (leave-dogs-out), never randomly by row. Neighboring readings are almost identical, so a random split inflates scores.

## Regenerate
```bash
python3 ml/synthetic/generate_small_dog_telemetry.py                 # same data (seed 42)
python3 ml/synthetic/generate_small_dog_telemetry.py --days 14 --seed 7
```
Needs only numpy and pandas. Scenario intensities, dog list and physiology coefficients are at the top of the script.

## Before HRV goes into the real system
HRV is new to FurFeel. To use it beyond this dataset you'd need: firmware to compute RMSSD/SDNN from MAX30102 beat intervals, `hrv_rmssd_ms`/`hrv_sdnn_ms` columns in the payload (`docs/07`) and `telemetry_readings` (`docs/09` + a migration), and an ADR (`docs/02`). PPG-based HRV on a moving dog is noisy, so validate it against a chest strap (e.g. Polar H10) if you can.

## Vet validation plan
1. Send the vet `vet_review_blind_sample.csv` only.
2. Compare their `vet_stress_level` with `vet_review_answer_key.csv`. Report percent agreement and Cohen's kappa.
3. Where they disagree, adjust the scenario intensities or `LEVEL_CUTS` in the script, regenerate, and record the change in an ADR (`docs/02`).
