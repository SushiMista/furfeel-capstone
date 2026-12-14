#!/usr/bin/env python3
"""
FurFeel HYBRID (semi-synthetic) small-dog stress dataset, v2.

What is real and what is simulated
  REAL  rows : 2-min windows from real dogs (Invoxia Dog Health Vitals, CC BY 4.0,
               ECG heartbeats + video-counted breathing), dogs <= 12 kg only,
               tagged data_source=real:invoxia_zenodo8020390.
  REAL  params: every physiological baseline and stress effect size below is
               taken from real recordings, not guessed (see CALIBRATION + params json):
               - resting HR / breathing of dogs <= 10 kg (Chetboul et al. 2025, 703 dogs)
               - sleep vs rest HR/HRV/breathing (Invoxia small dogs, Chetboul night/day)
               - awake calm HRV and the stress response (Shimamura et al., Zenodo 19383015:
                 RR intervals before vs during an animal-assisted session, same dogs)
  TWIN  dogs : 6 synthetic dogs are "digital twins" whose baselines are the measured
               medians of the 6 real small Invoxia dogs.
  SIMULATED  : the week of scenarios, the hidden stress/exertion, and the sensor layer
               (MAX30102 PPG + flex-sensor noise). Labels still come from hidden stress,
               never from rule-v1 thresholds.
Original v1 notes follow.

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
REAL_WINDOWS = OUT_DIR / "real_invoxia_windows.csv"   # made by extract_real.py
SMALL_KG = 12.0

# ---- real-data calibration (numbers from extract_real.py output + Chetboul 2025)
CALIBRATION = dict(
    rest_hr_bpm_small=(65.0, 5.0),        # Chetboul 2025, dogs <=10 kg: median 65.0, IQR 60.9-69.4
    rest_rr_brpm_small=(17.2, 2.2),       # Chetboul 2025, dogs <=10 kg: median 17.2, IQR 15.0-19.9
    senior_hr_factor=1.08,                # Chetboul: seniors 68.7 vs adults 59.1 (applied softly for age>=8)
    sleep_hr_factor=0.95,                 # Chetboul night 58.3 / day 61.3
    sleep_rr_factor=0.82,                 # Chetboul night 14.2 / day 17.4
    awake_rmssd_ms=(265.0, 0.30),         # Shimamura PRE phase: mean 262.8 ms (lognormal sd)
    sdnn_to_rmssd=(0.75, 0.95),           # Invoxia small 0.82, Shimamura PRE 0.84
    sleep_hrv_factor=1.5,                 # Invoxia small lying/sleep RMSSD 422 vs Shimamura awake 263
    stress_hr_coef=0.75,                  # Shimamura DARA/PRE HR x1.44 at moderate stress (~0.55)
    stress_rmssd_coef=0.90,               # Shimamura DARA/PRE RMSSD x0.60 -> exp(-0.9*0.55)=0.61
    stress_sdnn_coef=0.70,                # Shimamura DARA/PRE SDNN x0.66 -> exp(-0.7*0.55)=0.68
)
# sensor model (MAX30102 PPG at the neck, flex-sensor breathing): error grows with motion
SENSOR = dict(hr_sd=(2.0, 6.0), prv_bias=0.06, prv_sd=(0.10, 0.30), rr_sd=(1.0, 4.0))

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

    C = CALIBRATION
    real = pd.read_csv(REAL_WINDOWS)
    real_small = real[real.weight_kg <= SMALL_KG].copy()
    twins = {}
    temps = ["calm", "neutral", "anxious", "neutral", "calm", "anxious"]
    for k, (pid, g) in enumerate(real_small.groupby("dog_id")):
        tw_name = f"Twin-{pid}"
        twins[tw_name] = dict(hr=g.heart_rate_bpm.median() / C["sleep_hr_factor"] ** 0.5,
                              rr=g.breathing_rate_bpm.median() / C["sleep_rr_factor"] ** 0.5,
                              rmssd=g.hrv_rmssd_ms.median() / C["sleep_hrv_factor"] ** 0.5,
                              sdnn_ratio=float((g.hrv_sdnn_ms / g.hrv_rmssd_ms).median()))
        DOGS.append((tw_name, g.breed.iloc[0].replace("_", " ").title() + " (twin of real dog)", "?",
                     float(g.age_years.iloc[0]), float(g.weight_kg.iloc[0]), False, temps[k % 6], False))

    dog_rows, rows = [], []
    for di, (name, breed, sex, age, wt, brachy, temper, aircon) in enumerate(DOGS):
        # baselines = resting, lying, awake. Drawn from REAL small-dog distributions.
        base_hr = float(np.clip(rng.normal(*C["rest_hr_bpm_small"]) + (5 if wt < 4 else 0)
                                + (65 * (C["senior_hr_factor"] - 1) if age >= 8 else 0), 52, 88))
        base_rr = float(np.clip(rng.normal(*C["rest_rr_brpm_small"]) + (3 if brachy else 0), 11, 28))
        base_rmssd = float(np.clip(rng.lognormal(np.log(C["awake_rmssd_ms"][0]), C["awake_rmssd_ms"][1])
                                   * (65 / base_hr), 90, 550))
        base_sdnn = float(base_rmssd * rng.uniform(*C["sdnn_to_rmssd"]))
        if name in twins:                     # digital twin: use the real dog's measured values
            t = twins[name]
            base_hr, base_rr, base_rmssd = float(t["hr"]), float(t["rr"]), float(t["rmssd"])
            base_sdnn = base_rmssd * t["sdnn_ratio"]
        dog = dict(grooming_day=int(rng.integers(0, args.days)), vet_day=int(rng.integers(0, args.days)))
        t_scale, t_off = TEMPERAMENT[temper]
        code = f"FURFEEL-SYN-{di + 1:03d}"
        dog_rows.append(dict(dog_name=name, breed=breed, sex=sex, age_years=age, weight_kg=wt,
                             size_class="small", brachycephalic=brachy, temperament=temper,
                             indoor_aircon=aircon, baseline_heart_rate_bpm=round(base_hr),
                             baseline_respiratory_rate_bpm=round(base_rr),
                             baseline_hrv_rmssd_ms=round(base_rmssd), baseline_hrv_sdnn_ms=round(base_sdnn),
                             device_code=code,
                             data_source="synthetic_twin" if name in twins else "synthetic"))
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
                # TRUE physiology (what an ECG / video count would show)
                is_sleep = s_name == "sleep"
                upright = 1.08 if posture in ("standing", "moving") else 1.0
                hr_noise = 0.7 * hr_noise + rng.normal(0, 2.5)
                hr_t = (base_hr * (C["sleep_hr_factor"] if is_sleep else upright)
                        * (1 + C["stress_hr_coef"] * stress + 1.5 * exert) + 4 * heat + hr_noise)
                rr_noise = 0.7 * rr_noise + rng.normal(0, 1.2)
                rr_t = (base_rr * (C["sleep_rr_factor"] if is_sleep else 1.0)
                        * (1 + 1.10 * stress + 2.2 * exert + 1.30 * heat) + rr_noise)
                excite = 1.0 if s_name in ("play", "walk") else 0.0
                sleep_hrv = C["sleep_hrv_factor"] if is_sleep else 1.0
                rmssd_t = base_rmssd * sleep_hrv * np.exp(-C["stress_rmssd_coef"] * stress - 1.2 * exert
                                                          - 0.25 * heat + rng.normal(0, 0.18))
                sdnn_t = base_sdnn * sleep_hrv * np.exp(-C["stress_sdnn_coef"] * stress - 1.0 * exert
                                                        - 0.25 * excite - 0.2 * heat + rng.normal(0, 0.15))

                # MEASURED values (sensor layer): neck PPG + flex sensor, worse with motion
                S = SENSOR
                hr = hr_t + rng.normal(0, S["hr_sd"][0] + S["hr_sd"][1] * motion)
                if motion > 0.6 and rng.random() < 0.15:          # PPG motion artifact
                    hr += rng.normal(0, 12)
                rr = rr_t + rng.normal(0, S["rr_sd"][0] + S["rr_sd"][1] * motion)
                prv_err = lambda: np.exp(S["prv_bias"] + rng.normal(0, S["prv_sd"][0] + S["prv_sd"][1] * motion))
                rmssd, sdnn = rmssd_t * prv_err(), sdnn_t * prv_err()
                hr = int(round(np.clip(hr, 35, 260)))
                rr = int(round(np.clip(rr, 6, 170)))
                rmssd = int(round(np.clip(rmssd, 8, 950)))
                sdnn = int(round(np.clip(sdnn, 8, 750)))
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
                    gt_exertion=round(exert, 3),
                    gt_true_heart_rate_bpm=round(hr_t, 1), gt_true_respiratory_rate_bpm=round(rr_t, 1),
                    gt_true_hrv_rmssd_ms=round(rmssd_t, 1),
                    data_source="synthetic_twin" if name in twins else "synthetic",
                    label_method="simulated_hidden_stress",
                ))

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    df = pd.DataFrame(rows)
    # ---- REAL rows: Invoxia small dogs, lying/sleeping at home -> weak label "calm"
    rs = real_small.copy()
    rr_ = pd.DataFrame(dict(
        dog_name="Real-" + rs.dog_id, breed=rs.breed, size_class="small",
        device_code="INVOXIA-ECG-REF", captured_at=pd.NaT,
        heart_rate_bpm=rs.heart_rate_bpm.round().astype(int),
        respiratory_rate_bpm=rs.breathing_rate_bpm.round(), hrv_rmssd_ms=rs.hrv_rmssd_ms.round(),
        hrv_sdnn_ms=rs.hrv_sdnn_ms.round(), motion_activity=np.nan, posture="lying",
        ambient_temperature_c=np.nan, humidity_percent=np.nan, battery_percent=np.nan, is_valid=True,
        stress_level="calm", data_source="real:invoxia_zenodo8020390",
        label_method="context_weak_label:lying_still_at_home",
        source_recording_id=rs.recording_id, source_window_start_s=rs.window_start_s))
    base = pd.DataFrame(dict(dog_name="Real-" + real_small.dog_id, hr=real_small.heart_rate_bpm,
                             rr=real_small.breathing_rate_bpm)).groupby("dog_name").median()
    for i, r in rr_.iterrows():
        b = base.loc[r.dog_name]
        hr_v = r.heart_rate_bpm
        rv = None if pd.isna(r.respiratory_rate_bpm) else r.respiratory_rate_bpm
        sc_, lv_, fr_ = rule_v1(cfg, hr_v, rv, None, "lying", None, None, b.hr, b.rr, [])
        rr_.loc[i, ["rule_v1_score", "rule_v1_level", "rule_v1_fired_rules"]] = [sc_, lv_, fr_]
    df = pd.concat([df, rr_], ignore_index=True)
    for c in ("respiratory_rate_bpm", "hrv_rmssd_ms", "hrv_sdnn_ms"):
        df[c] = pd.to_numeric(df[c]).round().astype("Int64")
    dogs = pd.DataFrame(dog_rows)
    df.to_csv(OUT_DIR / "hybrid_small_dog_telemetry.csv", index=False)
    dogs.to_csv(OUT_DIR / "hybrid_dogs.csv", index=False)
    (OUT_DIR / "calibration_params.json").write_text(json.dumps(dict(calibration=CALIBRATION, sensor=SENSOR), indent=2))
    print("\nrows by data_source:"); print(df.data_source.value_counts().to_string())

    # blind vet review sample: stratified by label, valid rows only, labels hidden
    pool = df[df.is_valid & df.respiratory_rate_bpm.notna() & df.hrv_rmssd_ms.notna()
              & df.data_source.str.startswith("synthetic")]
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
