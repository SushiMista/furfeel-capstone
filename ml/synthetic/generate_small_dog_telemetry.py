#!/usr/bin/env python3
"""
Generate a SYNTHETIC small-dog stress telemetry dataset for FurFeel.

Purpose: training/evaluation data for the future Random Forest (rf-v1) until
expert-labeled real data exists. Every row is simulated and marked
data_source=synthetic. Labels must be reviewed by a licensed veterinarian
(see vet_review_blind_sample.csv) before any claim of clinical validity.

How labels are made (important for the defense):
  Labels are NOT computed from the rule-v1 thresholds. Each dog lives through
  a simulated week of scenarios (sleep, walks, play, vet visits, storms,
  fireworks, separation, grooming...). Each scenario sets a hidden "stress"
  level and a separate hidden "exertion" level. Sensor readings are driven by
  BOTH (plus heat and noise), but the label comes only from hidden stress.
  So a dog playing hard has high HR but is labeled calm, and a frozen,
  trembling dog during fireworks has low motion but is labeled high. This is
  exactly where a learned model can beat fixed rules.

HRV (heart rate variability), as pulse-rate variability from the MAX30102 PPG
over each 2-min window:
  hrv_rmssd_ms  falls mainly with negative stress (vagal withdrawal)
  hrv_sdnn_ms   falls more with exertion/excitement (play, walks)
  Both rise during sleep and fall a little with heat. Both are blank when the
  dog moves too much for a clean PPG window (common on real wearables).
  Literature direction: stressors raise HR and lower RMSSD in dogs
  (Katayama 2016; Zupan 2016); sleep raises RMSSD/SDNN (Kis 2014).

Usage:
  python3 ml/synthetic/generate_small_dog_telemetry.py            # defaults
  python3 ml/synthetic/generate_small_dog_telemetry.py --days 14 --seed 7
"""
import argparse
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd

REPO = Path(__file__).resolve().parents[2]
CONFIG_PATH = REPO / "packages" / "shared" / "classifier_config.json"
OUT_DIR = Path(__file__).resolve().parent / "data"

LEVELS = ["calm", "mild", "moderate", "high"]
LEVEL_CUTS = [0.20, 0.42, 0.66]          # hidden stress -> label
POSTURES = ["lying", "sitting", "standing", "moving"]
STEP_MIN = 2                              # one summarized reading every 2 min
DAY_START_H, DAY_END_H = 7, 22            # collar worn 07:00-22:00 local
MANILA = timezone(timedelta(hours=8))

# name, breed, sex, age_years, weight_kg, brachycephalic, temperament, has_aircon
DOGS = [
    ("Choco",   "Shih Tzu",            "M", 4,  6.2, True,  "neutral", True),
    ("Snow",    "Shih Tzu",            "F", 7,  5.4, True,  "calm",    False),
    ("Kimchi",  "Shih Tzu",            "F", 2,  4.9, True,  "anxious", True),
    ("Peanut",  "Pomeranian",          "M", 3,  2.8, False, "anxious", False),
    ("Coco",    "Pomeranian",          "F", 6,  3.1, False, "neutral", True),
    ("Tofu",    "Chihuahua",           "M", 5,  2.3, False, "anxious", False),
    ("Yumi",    "Chihuahua",           "F", 9,  2.6, False, "neutral", False),
    ("Biscuit", "Toy Poodle",          "M", 3,  3.4, False, "neutral", True),
    ("Nala",    "Maltese",             "F", 4,  3.2, False, "calm",    False),
    ("Pepper",  "Pug",                 "M", 5,  8.1, True,  "calm",    False),
    ("Lucky",   "Pug",                 "M", 8,  8.7, True,  "neutral", True),
    ("Ollie",   "Miniature Dachshund", "M", 6,  5.0, False, "neutral", False),
    ("Sushi",   "Yorkshire Terrier",   "F", 2,  2.9, False, "anxious", True),
    ("Brownie", "Aspin (small mix)",   "F", 4,  7.5, False, "calm",    False),
    ("Bantay",  "Jack Russell Terrier","M", 3,  6.8, False, "neutral", False),
    ("Mimi",    "French Bulldog",      "F", 5,  9.6, True,  "anxious", True),
]
TEMPERAMENT = {"calm": (0.75, 0.00), "neutral": (1.00, 0.02), "anxious": (1.30, 0.06)}

# stress (lo,hi), exertion (lo,hi), motion (mean,sd), posture probs (lying,sitting,standing,moving),
# duration minutes (lo,hi), scale_by_temperament
SCENARIOS = {
    "sleep":        dict(s=(0.00, 0.04), e=(0.00, 0.00), m=(0.05, 0.03), p=(0.95, 0.04, 0.01, 0.00), scale=False),
    "rest":         dict(s=(0.00, 0.08), e=(0.00, 0.03), m=(0.14, 0.06), p=(0.65, 0.20, 0.13, 0.02), scale=False),
    "awake_calm":   dict(s=(0.02, 0.12), e=(0.05, 0.15), m=(0.32, 0.10), p=(0.20, 0.25, 0.42, 0.13), scale=False),
    "walk":         dict(s=(0.00, 0.12), e=(0.35, 0.60), m=(0.68, 0.10), p=(0.00, 0.03, 0.12, 0.85), d=(20, 40), scale=False),
    "play":         dict(s=(0.05, 0.20), e=(0.55, 0.85), m=(0.82, 0.10), p=(0.00, 0.03, 0.07, 0.90), d=(8, 25),  scale=False),
    "visitor":      dict(s=(0.20, 0.45), e=(0.10, 0.20), m=(0.50, 0.15), p=(0.05, 0.15, 0.45, 0.35), d=(15, 60), scale=True),
    "car_ride":     dict(s=(0.30, 0.60), e=(0.00, 0.05), m=(0.30, 0.12), p=(0.25, 0.35, 0.35, 0.05), d=(20, 60), scale=True),
    "grooming":     dict(s=(0.40, 0.72), e=(0.05, 0.08), m=(0.34, 0.12), p=(0.05, 0.25, 0.62, 0.08), d=(30, 75), scale=True),
    "vet_visit":    dict(s=(0.50, 0.90), e=(0.05, 0.10), m=(0.30, 0.15), p=(0.12, 0.25, 0.50, 0.13), d=(30, 70), scale=True),
    "separation":   dict(s=(0.22, 0.58), e=(0.10, 0.25), m=(0.45, 0.20), p=(0.25, 0.15, 0.20, 0.40), d=(60, 240), scale=True),
    "thunderstorm": dict(s=(0.42, 0.85), e=(0.00, 0.05), m=(0.22, 0.12), p=(0.45, 0.20, 0.27, 0.08), scale=True),
    "fireworks":    dict(s=(0.62, 1.00), e=(0.02, 0.08), m=(0.30, 0.20), p=(0.32, 0.15, 0.25, 0.28), scale=True),
}


def build_day(rng, day_idx, n_steps, weekday, global_events, dog):
    """Return per-step scenario names for one dog-day."""
    t = lambda h, m=0: int(((h - DAY_START_H) * 60 + m) / STEP_MIN)
    scn = np.empty(n_steps, dtype=object)

    # background: awake/rest blocks, midday nap, evening wind-down
    i = 0
    while i < n_steps:
        hour = DAY_START_H + i * STEP_MIN / 60
        if 12.5 <= hour < 15:
            name, dur = ("sleep" if rng.random() < 0.6 else "rest"), rng.integers(30, 90)
        elif hour >= 20.5:
            name, dur = ("sleep" if hour >= 21.2 else "rest"), 30
        else:
            name = "awake_calm" if rng.random() < 0.5 else "rest"
            dur = rng.integers(20, 60) if name == "awake_calm" else rng.integers(30, 110)
        k = max(1, int(dur / STEP_MIN))
        scn[i:i + k] = name
        i += k

    def place(name, start_min_abs, dur_min):
        a = max(0, int((start_min_abs - DAY_START_H * 60) / STEP_MIN))
        b = min(n_steps, a + max(1, int(dur_min / STEP_MIN)))
        scn[a:b] = name

    def rand_dur(name):
        lo, hi = SCENARIOS[name]["d"]
        return int(rng.integers(lo, hi + 1))

    is_weekend = weekday >= 5
    if not is_weekend and rng.random() < 0.65:                       # owner at work
        place("separation", rng.integers(9 * 60, 13 * 60), rand_dur("separation"))
    if rng.random() < 0.8:
        place("walk", rng.integers(7 * 60 + 10, 8 * 60 + 15), rand_dur("walk"))
    if rng.random() < 0.7:
        place("walk", rng.integers(17 * 60, 18 * 60 + 30), rand_dur("walk"))
    for _ in range(rng.poisson(1.6)):
        place("play", rng.integers(9 * 60, 20 * 60), rand_dur("play"))
    if rng.random() < (0.6 if is_weekend else 0.35):
        place("visitor", rng.integers(10 * 60, 19 * 60), rand_dur("visitor"))
    if rng.random() < 0.22:
        place("car_ride", rng.integers(9 * 60, 18 * 60), rand_dur("car_ride"))
    if day_idx == dog["grooming_day"]:
        place("grooming", rng.integers(9 * 60, 16 * 60), rand_dur("grooming"))
    if rng.random() < 0.15:                                          # doorbell / delivery / stray dogs outside
        place("visitor", rng.integers(9 * 60, 20 * 60), int(rng.integers(8, 20)))
    if day_idx == dog["vet_day"]:
        place("vet_visit", rng.integers(9 * 60, 16 * 60), rand_dur("vet_visit"))
    for (d, name, start, dur) in global_events:                     # shared weather/fiesta
        if d == day_idx:
            place(name, start, dur)
    return scn


def rule_v1(cfg, hr, rr, motion, posture, temp, hum, base_hr, base_rr, prev_scores):
    r = cfg["scoring_rules"]
    score, reasons = 0, []

    def tiers(rule, val):
        nonlocal score
        for t in rule["tiers"]:
            if val >= t["min"] and (t["max"] is None or val < t["max"]):
                score += t["points"]; reasons.append(t["reason"]); return

    if hr is not None:
        tiers(r["heart_rate_elevated"], hr / base_hr)
    if rr is not None:
        tiers(r["respiratory_elevated"], rr / base_rr)
    if motion is not None:
        tiers(r["motion_restlessness"], motion)
    pm = r["posture_moving_with_high_motion"]
    if posture == pm["posture"] and motion is not None and motion >= pm["motion_activity_min"]:
        score += pm["points"]; reasons.append(pm["reason"])
    env = r["environmental_amplifier"]
    if (temp is not None and temp > env["ambient_temperature_c_above"]) or \
       (hum is not None and hum > env["humidity_percent_above"]):
        score += env["points"]; reasons.append(env["reason"])
    tr = r["rising_trend"]
    w = tr["window_size"]
    if len(prev_scores) >= w and all(prev_scores[-w:][i] < prev_scores[-w:][i + 1] for i in range(w - 1)):
        score += tr["points"]; reasons.append(tr["reason"])
    level = "calm"
    for name, b in cfg["level_thresholds"].items():
        if name.startswith("_"):
            continue
        if score >= b["min"] and (b["max"] is None or score <= b["max"]):
            level = name
    return score, level, " | ".join(reasons) if reasons else "(none)"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=7)
    ap.add_argument("--start", default="2026-11-16", help="first local date (YYYY-MM-DD)")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--vet-sample-per-level", type=int, default=100)
    args = ap.parse_args()

    rng = np.random.default_rng(args.seed)
    cfg = json.loads(CONFIG_PATH.read_text())
    vr = cfg["validation_ranges"]
    start_date = datetime.strptime(args.start, "%Y-%m-%d").replace(tzinfo=MANILA)
    n_steps = int((DAY_END_H - DAY_START_H) * 60 / STEP_MIN)

    # shared events: two afternoon/evening thunderstorms, one fiesta fireworks night
    global_events = [
        (min(1, args.days - 1), "thunderstorm", 15 * 60 + 30, 60),
        (min(4, args.days - 1), "thunderstorm", 19 * 60, 80),
        (min(5, args.days - 1), "fireworks", 20 * 60, 90),
    ]
    # daily weather (Metro Manila, Nov): min ~25 C, max 30-34 C
    weather = [(rng.normal(25.0, 0.8), rng.normal(31.5, 1.3)) for _ in range(args.days)]

    dog_rows, rows = [], []
    for di, (name, breed, sex, age, wt, brachy, temper, aircon) in enumerate(DOGS):
        base_hr = float(np.clip(rng.normal(112, 9) + (8 if wt < 3.5 else 0) - (5 if age >= 8 else 0), 88, 145))
        base_rr = float(np.clip(rng.normal(22, 2.5) + (4 if brachy else 0), 15, 32))
        # resting awake HRV: dogs show strong sinus arrhythmia; faster-hearted small dogs sit lower
        base_rmssd = float(np.clip(rng.lognormal(np.log(85), 0.25) * (112 / base_hr) * (0.85 if age >= 8 else 1.0), 35, 190))
        base_sdnn = float(np.clip(base_rmssd * rng.uniform(1.05, 1.35), 40, 220))
        dog = dict(grooming_day=int(rng.integers(0, args.days)), vet_day=int(rng.integers(0, args.days)))
        t_scale, t_off = TEMPERAMENT[temper]
        code = f"FURFEEL-SYN-{di + 1:03d}"
        dog_rows.append(dict(dog_name=name, breed=breed, sex=sex, age_years=age, weight_kg=wt,
                             size_class="small", brachycephalic=brachy, temperament=temper,
                             indoor_aircon=aircon, baseline_heart_rate_bpm=round(base_hr),
                             baseline_respiratory_rate_bpm=round(base_rr),
                             baseline_hrv_rmssd_ms=round(base_rmssd), baseline_hrv_sdnn_ms=round(base_sdnn),
                             device_code=code,
                             data_source="synthetic"))
        prev_scores = []
        for d in range(args.days):
            day = start_date + timedelta(days=d)
            scn = build_day(rng, d, n_steps, day.weekday(), global_events, dog)
            tmin, tmax = weather[d]
            stress = exert = 0.0
            hr_noise = rr_noise = m_noise = 0.0
            posture = "standing"
            battery = 100.0 - rng.uniform(0, 3)
            cur, target_s, target_e = None, 0.0, 0.0
            for i in range(n_steps):
                s_name = scn[i]
                sc = SCENARIOS[s_name]
                if s_name != cur:                       # new episode: draw its intensity
                    cur = s_name
                    target_s = rng.uniform(*sc["s"])
                    if sc["scale"]:
                        target_s *= t_scale * rng.uniform(0.85, 1.15)
                    target_s = min(1.0, target_s + t_off)
                    target_e = rng.uniform(*sc["e"])
                ts = day.replace(hour=DAY_START_H) + timedelta(minutes=i * STEP_MIN)
                h = ts.hour + ts.minute / 60
                outdoor = s_name in ("walk", "play", "vet_visit", "car_ride")
                temp = tmin + (tmax - tmin) * np.exp(-((h - 14) / 4.0) ** 2) + rng.normal(0, 0.3)
                if aircon and not outdoor and 12 <= h < 17:
                    temp = rng.normal(25.5, 0.4)
                if outdoor:
                    temp += 1.0
                if s_name == "thunderstorm":
                    temp -= 2.5
                hum = 84 - 2.3 * (temp - 26) + rng.normal(0, 3) + (10 if s_name == "thunderstorm" else 0)
                hum = float(np.clip(hum, 50, 98))
                heat = max(0.0, temp - 29.0) / 5.0 * (1.6 if brachy else 1.0)

                # hidden state dynamics: fast onset, slow recovery
                ts_eff = min(1.0, target_s + (0.15 * heat if brachy else 0.05 * heat))
                stress += (0.45 if ts_eff > stress else 0.12) * (ts_eff - stress)
                exert += (0.60 if target_e > exert else 0.20) * (target_e - exert)
                label_val = stress + rng.normal(0, 0.035)
                level = LEVELS[int(np.searchsorted(LEVEL_CUTS, label_val))]

                # posture (sticky) and motion
                if rng.random() > 0.7 or posture not in POSTURES:
                    posture = rng.choice(POSTURES, p=sc["p"])
                m_noise = 0.6 * m_noise + rng.normal(0, sc["m"][1] * 0.6)
                pacing = 0.25 if s_name in ("separation", "visitor", "fireworks") else 0.05
                motion = sc["m"][0] + m_noise + pacing * stress
                if posture == "lying":
                    motion = min(motion, 0.30)
                elif posture == "sitting":
                    motion = min(motion, 0.40)
                elif posture == "moving":
                    motion = max(motion, 0.45)
                motion = float(np.clip(motion, 0, 1))

                # physiology
                sleep_dip = 0.9 if s_name == "sleep" else 1.0
                hr_noise = 0.7 * hr_noise + rng.normal(0, 4)
                hr = base_hr * sleep_dip * (1 + 0.60 * stress + 0.80 * exert) + 8 * heat + hr_noise
                if motion > 0.6 and rng.random() < 0.15:          # PPG motion artifact
                    hr += rng.normal(0, 12)
                rr_noise = 0.7 * rr_noise + rng.normal(0, 2)
                rr = base_rr * sleep_dip * (1 + 1.10 * stress + 1.80 * exert + 1.30 * heat) + rr_noise
                hr = int(round(np.clip(hr, 50, 260)))
                rr = int(round(np.clip(rr, 8, 170)))

                # HRV (log-normal noise; positive excitement hits SDNN more than RMSSD)
                excite = 1.0 if s_name in ("play", "walk") else 0.0
                sleep_hrv = 1.35 if s_name == "sleep" else 1.0
                rmssd = base_rmssd * sleep_hrv * np.exp(-1.5 * stress - 0.7 * exert - 0.25 * heat + rng.normal(0, 0.18))
                sdnn = base_sdnn * sleep_hrv * np.exp(-0.9 * stress - 1.0 * exert - 0.25 * excite - 0.2 * heat + rng.normal(0, 0.15))
                rmssd = int(round(np.clip(rmssd, 5, 300)))
                sdnn = int(round(np.clip(sdnn, 6, 320)))
                if motion > 0.65 and rng.random() < 0.6 or rng.random() < 0.01:
                    rmssd = sdnn = None                           # PPG window too noisy -> no HRV

                # sensor faults
                is_valid = True
                rr_out = rr if rng.random() > 0.012 else None    # respiratory dropout -> null
                hr_out = hr
                if rng.random() < 0.002:                          # out-of-range HR glitch
                    hr_out = int(rng.choice([0, 12, 305, 320]))
                    is_valid = False
                    rmssd = sdnn = None
                hr_valid = hr_out if vr["heart_rate_bpm"]["min"] <= hr_out <= vr["heart_rate_bpm"]["max"] else None

                battery -= (4.2 + rng.normal(0, 0.3)) * STEP_MIN / 60
                battery = max(battery, 5)

                score, rlevel, fired = rule_v1(cfg, hr_valid, rr_out, motion, posture,
                                               temp, hum, base_hr, base_rr, prev_scores)
                prev_scores.append(score)

                rows.append(dict(
                    dog_name=name, breed=breed, size_class="small", device_code=code,
                    captured_at=ts.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
                    heart_rate_bpm=hr_out, respiratory_rate_bpm=rr_out,
                    hrv_rmssd_ms=rmssd, hrv_sdnn_ms=sdnn,
                    motion_activity=round(motion, 3), posture=posture,
                    ambient_temperature_c=round(temp, 1), humidity_percent=round(hum, 1),
                    battery_percent=int(round(battery)), is_valid=is_valid,
                    stress_level=level,
                    rule_v1_score=score, rule_v1_level=rlevel, rule_v1_fired_rules=fired,
                    gt_scenario=s_name, gt_latent_stress=round(stress, 3),
                    gt_exertion=round(exert, 3), data_source="synthetic",
                ))

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    df = pd.DataFrame(rows)
    for c in ("respiratory_rate_bpm", "hrv_rmssd_ms", "hrv_sdnn_ms"):
        df[c] = df[c].astype("Int64")
    dogs = pd.DataFrame(dog_rows)
    df.to_csv(OUT_DIR / "synthetic_small_dog_telemetry.csv", index=False)
    dogs.to_csv(OUT_DIR / "synthetic_small_dogs.csv", index=False)

    # blind vet review sample: stratified by label, valid rows only, labels hidden
    pool = df[df.is_valid & df.respiratory_rate_bpm.notna() & df.hrv_rmssd_ms.notna()]
    samp = (pool.groupby("stress_level", group_keys=False)
                .apply(lambda g: g.sample(min(len(g), args.vet_sample_per_level), random_state=args.seed), include_groups=True)
                .sample(frac=1, random_state=args.seed).reset_index())
    samp["review_id"] = [f"R{i + 1:04d}" for i in range(len(samp))]
    samp = samp.merge(dogs[["dog_name", "age_years", "weight_kg", "brachycephalic",
                            "baseline_heart_rate_bpm", "baseline_respiratory_rate_bpm",
                            "baseline_hrv_rmssd_ms"]], on="dog_name")
    samp["local_time"] = pd.to_datetime(samp.captured_at).dt.tz_convert("Asia/Manila").dt.strftime("%Y-%m-%d %H:%M")
    blind_cols = ["review_id", "dog_name", "breed", "age_years", "weight_kg", "brachycephalic",
                  "baseline_heart_rate_bpm", "baseline_respiratory_rate_bpm", "baseline_hrv_rmssd_ms",
                  "local_time", "heart_rate_bpm", "respiratory_rate_bpm", "hrv_rmssd_ms", "hrv_sdnn_ms", "motion_activity", "posture",
                  "ambient_temperature_c", "humidity_percent"]
    blind = samp.sort_values("review_id")[blind_cols].copy()
    blind["vet_stress_level"] = ""
    blind["vet_confidence_1to5"] = ""
    blind["vet_notes"] = ""
    blind.to_csv(OUT_DIR / "vet_review_blind_sample.csv", index=False)
    samp.sort_values("review_id")[["review_id", "stress_level", "gt_scenario", "rule_v1_level"]] \
        .to_csv(OUT_DIR / "vet_review_answer_key.csv", index=False)

    # summary
    print(f"rows: {len(df):,}  dogs: {len(dogs)}  days: {args.days}  step: {STEP_MIN} min")
    print("\nlabel distribution:")
    print(df.stress_level.value_counts(normalize=True).reindex(LEVELS).round(3).to_string())
    agree = (df.stress_level == df.rule_v1_level).mean()
    print(f"\nrule-v1 agreement with labels: {agree:.1%}")
    print("\nlabel vs rule-v1 (rows):")
    print(pd.crosstab(df.stress_level, df.rule_v1_level).reindex(index=LEVELS, columns=LEVELS, fill_value=0).to_string())
    print("\nmean features by label:")
    print(df.groupby("stress_level")[["heart_rate_bpm", "respiratory_rate_bpm", "hrv_rmssd_ms", "hrv_sdnn_ms", "motion_activity"]]
            .median().reindex(LEVELS).round(2).to_string())
    print(f"\nwrote to {OUT_DIR}")


if __name__ == "__main__":
    main()
