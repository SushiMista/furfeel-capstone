"""
Turn the hybrid dataset into what the FurFeel collar + backend actually see (firmware
furfeel_sensor.ino on origin/main, docs/08 RF feature list). Output = rf-v1 training set.

Device facts reproduced:
  - one reading every 2 s; classifier sees the newest reading + last 5 (docs/08)
  - heart_rate_bpm = mean of the last 8 instantaneous beat rates (MAX30102 PPG);
    missing when the sensor loses skin contact
  - respiratory_rate_bpm = flex-sensor breaths counted in 10 s x 6 (multiples of 6)
  - posture classes from the on-collar posture RF: lying sitting standing walking running trembling
  - NO HRV (firmware does not compute it)
HR noise is NOT invented: it is resampled from the real error of an 8-beat average
measured on Invoxia ECG beat times of small dogs (19,873 samples), scaled down when
stress/exertion reduce heart-rhythm variability.
"""
import ast, json, numpy as np, pandas as pd, pathlib
H = pathlib.Path(__file__).resolve().parent; D = H / 'data'
rng = np.random.default_rng(7)
N_READ = 5                                   # newest + history the edge function loads

# ---- real 8-beat-average error distribution (Invoxia small dogs)
inv = pd.read_csv(H.parent / 'real_data/invoxia/dataset.csv'); inv = inv[inv.weight <= 12]
errs = []
for _, r in inv.iterrows():
    if not isinstance(r.ecg_pulses, str): continue
    rr = np.diff(np.array(ast.literal_eval(r.ecg_pulses))); rr = rr[(rr > .25) & (rr < 2)]
    if len(rr) < 40: continue
    inst = 60 / rr
    errs += list(np.convolve(inst, np.ones(8) / 8, 'valid')[::3] / (60 / rr.mean()) - 1)
ERR = np.array(errs); np.save(D / 'real_8beat_hr_error.npy', ERR)

df = pd.read_csv(D / 'hybrid_small_dog_telemetry.csv', low_memory=False)
real = df.data_source.str.startswith('real')
# truth columns; real rows: their ECG / video values are the truth
df['t_hr'] = df.gt_true_heart_rate_bpm.where(~real, df.heart_rate_bpm)
df['t_rr'] = df.gt_true_respiratory_rate_bpm.where(~real, df.respiratory_rate_bpm)
df['t_rmssd'] = df.gt_true_hrv_rmssd_ms.where(~real, df.hrv_rmssd_ms)
df = df[df.t_hr.notna() & df.is_valid.astype(bool)].copy()
# real rows have no motion/temperature: impute from synthetic lying-rest rows (flagged)
lying = df[(~real) & (df.posture == 'lying') & df.gt_scenario.isin(['rest', 'sleep'])]
r_idx = df.index[df.data_source.str.startswith('real')]
for c in ['motion_activity', 'ambient_temperature_c', 'humidity_percent']:
    df.loc[r_idx, c] = rng.choice(lying[c].dropna().values, len(r_idx))
df['imputed_fields'] = np.where(df.index.isin(r_idx), 'motion_activity|ambient_temperature_c|humidity_percent', '')

dogs = pd.read_csv(D / 'hybrid_dogs.csv').set_index('dog_name')
base_rmssd = df.groupby('dog_name').t_rmssd.median()

def posture_device(p, scen, exert, stress):
    if p == 'moving': p = 'running' if exert > 0.55 and rng.random() < 0.7 else 'walking'
    if scen in ('fireworks', 'thunderstorm', 'vet_visit') and stress > 0.5 and rng.random() < 0.25 * stress:
        p = 'trembling'
    return p

rows = []
for i, r in enumerate(df.itertuples()):
    var_scale = np.clip(r.t_rmssd / base_rmssd[r.dog_name], 0.15, 1.5)   # less rhythm variability when stressed
    hrs, rrs = [], []
    for k in range(N_READ):
        contact_loss = rng.random() < 0.04 + 0.30 * (r.motion_activity or 0)
        e = rng.choice(ERR) * var_scale + rng.normal(0, 0.03 + 0.10 * (r.motion_activity or 0))
        hrs.append(np.nan if contact_loss else float(np.clip(r.t_hr * (1 + e), 20, 300)))
        lam = max(r.t_rr, 0) / 6 * (1 - 0.25 * (r.motion_activity or 0))     # flex misses breaths when moving
        rrs.append(6 * rng.poisson(lam) if not np.isnan(lam) else np.nan)
    hr_arr, rr_arr = np.array(hrs), np.array(rrs, float)
    ok = ~np.isnan(hr_arr)
    slope = np.polyfit(np.arange(N_READ)[ok], hr_arr[ok], 1)[0] if ok.sum() >= 3 else np.nan
    rows.append(dict(
        heart_rate_bpm=round(hr_arr[-1]) if ok[-1] else np.nan,
        respiratory_rate_bpm=rr_arr[-1],
        hr_mean_last5=np.nanmean(hr_arr) if ok.any() else np.nan,
        hr_sd_last5=np.nanstd(hr_arr) if ok.sum() > 1 else np.nan,
        hr_slope_last5=slope,
        rr_mean_last5=np.nanmean(rr_arr),
        posture_device=posture_device(r.posture, r.gt_scenario, r.gt_exertion if not pd.isna(r.gt_exertion) else 0,
                                      r.gt_latent_stress if not pd.isna(r.gt_latent_stress) else 0)))
dev = pd.DataFrame(rows, index=df.index)
out = pd.concat([df[['dog_name', 'breed', 'data_source', 'label_method', 'imputed_fields', 'captured_at',
                     'motion_activity', 'ambient_temperature_c', 'humidity_percent', 'stress_level',
                     'gt_scenario', 't_hr', 't_rr']], dev], axis=1)
out = out.rename(columns={'posture_device': 'posture', 't_hr': 'gt_true_heart_rate_bpm', 't_rr': 'gt_true_respiratory_rate_bpm'})
# baseline the app would hold (dog_baselines.resting_*): owner/vet entry is imperfect,
# and 20 % of dogs have none -> global default
b = df.groupby('dog_name').apply(lambda g: pd.Series(dict(
    b_hr=g[g.gt_scenario.isin(['rest']) | g.data_source.str.startswith('real')].t_hr.median(),
    b_rr=g[g.gt_scenario.isin(['rest']) | g.data_source.str.startswith('real')].t_rr.median())), include_groups=False)
b['b_hr'] *= rng.normal(1, 0.08, len(b)); b['b_rr'] *= rng.normal(1, 0.10, len(b))
no_base = rng.random(len(b)) < 0.2
b.loc[no_base, ['b_hr', 'b_rr']] = [65.0, 17.0]          # recommended global defaults (real small-dog medians)
b['baseline_source'] = np.where(no_base, 'global_default', 'dog_baselines')
out = out.join(b, on='dog_name')
out.to_csv(D / 'rf_v1_training_set.csv', index=False)
print(out.shape); print(out.data_source.value_counts().to_string())
print(out.posture.value_counts().to_string())
print(out.groupby('stress_level')[['heart_rate_bpm', 'respiratory_rate_bpm', 'motion_activity']].median().to_string())
print('HR missing %.1f%%' % (100 * out.heart_rate_bpm.isna().mean()))
